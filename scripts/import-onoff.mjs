// ig-onoff の DB → 職制ハブの DB（hr_*）へ、マスタだけを一度だけ移すスクリプト（docs/onoff.md「データの移し方」）。
// 移すのは担当区分・担当者・サービス・手順ひな形・標準セット。社員・アカウント・貸与物・案件・変更履歴・受付は移さない（手で入れる）。
// サービスには「入社のときに最初から選ぶ」（DEFAULT_ON_JOIN_NAMES）と Dialpad の職制（MEBIUS_DIALPAD_SHOKUSEI とそれ以外）も入れる。
// 本番サーバの中だけで流す（手元にデータを持ってこない）。素の Node + pg で動く（release の node_modules を使う）。
//
//   cd /var/www/app/ig-shokusei-hub/current
//   SOURCE_ENV=/var/www/_shared/apps/crhr-ig-onoff.env TARGET_ENV=/var/www/_shared/apps/app-ig-shokusei-hub.env \
//     node scripts/import-onoff.mjs                       # 確かめるだけ（何も書かない）
//   … node scripts/import-onoff.mjs --apply               # 移す（1 トランザクション。書いたあと読み直して合わなければ取り消す）
//
// 手元の試験では SOURCE_URL / TARGET_URL で接続文字列を直接渡せる（env ファイルより優先）。
// 接続文字列は画面に出さない（エラーの文面も伏せる）。
import pg from "pg";
import fs from "node:fs";
import {
  TABLES, TARGET_EMPTY_TABLES, MEMBER_MODEL, IGNORED_SOURCE_TABLES, checkSourceShape, checkTargetShape, connectionConfig, castOf, fingerprint, ident,
  parseEnvValue, planImport, redact, renderReport, selectExpr, targetColumns,
} from "./import-onoff-lib.mjs";

const secrets = [];
const say = (s) => console.log(redact(s, secrets));

function parseArgs(argv) {
  for (const a of argv) if (a !== "--apply") throw new Error(`知らない引数です: ${a}（使えるのは --apply）`);
  return { apply: argv.includes("--apply") };
}

function resolveUrl(prefix) {
  const direct = process.env[`${prefix}_URL`];
  if (direct) return direct;
  const file = process.env[`${prefix}_ENV`];
  if (!file) throw new Error(`${prefix}_ENV（env ファイルのパス）か ${prefix}_URL を指定してください`);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    throw new Error(`${prefix}_ENV を読めません: ${file}（${e.code ?? e.message}）`);
  }
  try {
    return parseEnvValue(text, "DATABASE_URL");
  } catch (e) {
    throw new Error(`${prefix}_ENV（${file}）: ${e.message}`);
  }
}

async function connect(url, label) {
  const cfg = connectionConfig(url);
  const client = new pg.Client({ connectionString: cfg.connectionString, ssl: cfg.ssl });
  try {
    await client.connect();
  } catch (e) {
    throw new Error(`${label} の DB につながりません: ${e.message}`);
  }
  await client.query(`SET TIME ZONE 'UTC'`);
  await client.query(`SET search_path TO ${ident(cfg.schema)}`);
  return { client, schema: cfg.schema };
}

async function columnsOf(client, schema, tables) {
  const { rows } = await client.query(
    `SELECT c.table_name, c.column_name, c.data_type, c.udt_name
       FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = $1 ${tables ? "AND c.table_name = ANY($2)" : ""}
      ORDER BY c.table_name, c.ordinal_position`,
    tables ? [schema, tables] : [schema],
  );
  const out = {};
  for (const r of rows) (out[r.table_name] ??= []).push(r);
  return out;
}

// ───────── ig-onoff を読む ─────────

async function readSource(url) {
  const { client, schema } = await connect(url, "ig-onoff");
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const sourceCols = await columnsOf(client, schema);
    const shape = checkSourceShape(sourceCols);
    if (shape.length) return { problems: shape };
    const [{ TimeZone: tz }] = (await client.query("SHOW TimeZone")).rows;
    const source = {};
    const counts = {};
    for (const spec of [MEMBER_MODEL, ...TABLES]) {
      const typeOf = new Map(sourceCols[spec.model].map((x) => [x.column_name, x.data_type]));
      const exprs = spec.cols.map((col) => selectExpr(col.src, col.kind, typeOf.get(col.src)));
      const order = (spec.key ?? ["id"]).map(ident).join(", ");
      const { rows } = await client.query(`SELECT ${exprs.join(", ")} FROM ${ident(spec.model)} ORDER BY ${order}`);
      source[spec.model] = rows;
      counts[spec.model] = rows.length;
    }
    for (const t of IGNORED_SOURCE_TABLES) if (sourceCols[t]) counts[`(${t})`] = "読まない";
    await client.query("COMMIT");
    return { problems: [], source, counts, tz };
  } finally {
    await client.end();
  }
}

// ───────── 職制ハブを読む ─────────

async function readTargetMeta(client, schema) {
  const targetCols = await columnsOf(client, schema, TABLES.map((s) => s.table));
  const problems = checkTargetShape(targetCols);
  const { rows: enumRows } = await client.query(
    `SELECT t.typname, e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = $1 AND t.typname LIKE 'hr\\_%' ORDER BY t.typname, e.enumsortorder`,
    [schema],
  );
  const enumValues = {};
  for (const r of enumRows) (enumValues[r.typname] ??= []).push(r.enumlabel);
  // サービスのつながり（マイグレーション 0040）が無ければ止める
  const { rows: [{ ok: hasLinks }] } = await client.query(`SELECT to_regclass('hr_service_shokusei') IS NOT NULL AND to_regclass('hr_service_infra') IS NOT NULL AS ok`);
  if (!hasLinks) {
    problems.push("職制ハブに hr_service_infra / hr_service_shokusei がありません（先にマイグレーション 0040 を流してください）");
    return { problems, enumValues, hubMembers: [], shokusei: [] };
  }
  const { rows: hubMembers } = await client.query(`SELECT m.id, m.name, m.email, m.archived_at IS NOT NULL AS archived FROM members m ORDER BY m.id`);
  const { rows: shokusei } = await client.query(`SELECT id, name FROM shokusei WHERE archived_at IS NULL ORDER BY sort_order, id`);
  return { problems, enumValues, hubMembers, shokusei };
}

/** 社員台帳の指紋（移す前後で変わっていないことを確かめる）。 */
async function peopleFingerprint(client) {
  const { rows: [r] } = await client.query(`SELECT count(*)::int AS n, coalesce(md5(string_agg(p::text, E'\\n' ORDER BY p.id)), '') AS h FROM hr_people p`);
  return `${r.n}:${r.h}`;
}

async function countTargets(client) {
  const out = {};
  for (const t of TARGET_EMPTY_TABLES) out[t] = Number((await client.query(`SELECT count(*)::int AS n FROM ${ident(t)}`)).rows[0].n);
  return out;
}

// ───────── 書く ─────────

async function insertRows(client, spec, rows) {
  if (!rows.length) return;
  const cols = targetColumns(spec);
  const casts = [...spec.cols.map(castOf), ...(spec.extra ?? []).map((x) => (x.kind === "int" ? "integer" : x.kind))];
  const chunk = Math.max(1, Math.floor(20000 / cols.length));
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params = [];
    const values = part.map((row) => `(${cols.map((col, j) => {
      params.push(row[col]);
      return `$${params.length}::${casts[j]}`;
    }).join(", ")})`);
    await client.query(`INSERT INTO ${ident(spec.table)} (${cols.map(ident).join(", ")}) VALUES ${values.join(", ")}`, params);
  }
}

async function readBack(client, spec) {
  const typeOf = new Map((await client.query(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`, [spec.table],
  )).rows.map((r) => [r.column_name, r.data_type]));
  const all = [...spec.cols.map((x) => ({ dst: x.dst, kind: x.kind })), ...(spec.extra ?? [])];
  const exprs = all.map((x) => selectExpr(x.dst, x.kind, typeOf.get(x.dst)));
  const order = (spec.key ? spec.cols.map((x) => x.dst) : ["id"]).map(ident).join(", ");
  return (await client.query(`SELECT ${exprs.join(", ")} FROM ${ident(spec.table)} ORDER BY ${order}`)).rows;
}

async function apply(client, plan) {
  const tables = TARGET_EMPTY_TABLES.map(ident).join(", ");
  // アプリが同時に書かないよう、移す間はマスタの表を書き込み禁止にする（読むのは止めない）。社員台帳も変わらないことを確かめる
  await client.query(`LOCK TABLE ${tables}, hr_people IN SHARE ROW EXCLUSIVE MODE`);
  const before = await countTargets(client);
  const notEmpty = Object.entries(before).filter(([, n]) => n > 0);
  if (notEmpty.length) throw new Error(`職制ハブのマスタの表が空ではないので止めます: ${notEmpty.map(([t, n]) => `${t}=${n}`).join(", ")}`);
  const peopleBefore = await peopleFingerprint(client);

  for (const spec of TABLES) await insertRows(client, spec, plan.rows[spec.table]);
  for (const spec of TABLES) {
    if (spec.key) continue;
    await client.query(
      `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT max(id) FROM ${ident(spec.table)}), 1), (SELECT max(id) FROM ${ident(spec.table)}) IS NOT NULL)`,
      [spec.table],
    );
  }
  for (const t of plan.hubTemplates) {
    await client.query(
      `INSERT INTO hr_task_templates (kind, team_id, timing, category, title, done_condition, anchor, offset_days, business_days, employments, companies, input_key, note, sort_order, active)
       VALUES ($1::hr_case_kind, $2, $3, $4, $5, $6, $7::hr_anchor, $8, $9, $10::text[], $11::text[], $12, $13, $14, $15)`,
      [t.kind, t.team_id, t.timing, t.category, t.title, t.done_condition, t.anchor, t.offset_days, t.business_days, t.employments, t.companies, t.input_key, t.note, t.sort_order, t.active],
    );
  }
  for (const r of plan.serviceShokusei) {
    await client.query(`INSERT INTO hr_service_shokusei (service_id, shokusei_id) VALUES ($1, $2)`, [r.service_id, r.shokusei_id]);
  }

  // 書いた内容を読み直して、組み立てた行と 1 行ずつ突き合わせる
  const mismatches = [];
  const after = await countTargets(client);
  for (const spec of TABLES) {
    const planned = plan.rows[spec.table];
    const extra = spec.table === "hr_task_templates" ? plan.hubTemplates.length : 0;
    if (after[spec.table] !== planned.length + extra) mismatches.push(`${spec.table}: 行数 ${after[spec.table]}（予定 ${planned.length + extra}）`);
    const cols = targetColumns(spec);
    const back = await readBack(client, spec);
    const backByKey = new Map(back.map((r) => [spec.key ? cols.map((c) => r[c]).join(":") : r.id, r]));
    let diff = 0;
    for (const row of planned) {
      const got = backByKey.get(spec.key ? cols.map((c) => row[c]).join(":") : row.id);
      if (!got || fingerprint(got, cols) !== fingerprint(row, cols)) diff++;
    }
    if (diff) mismatches.push(`${spec.table}: 中身が違う行 ${diff}`);
  }
  const { rows: [{ n: hubTpl }] } = await client.query(`SELECT count(*)::int AS n FROM hr_task_templates WHERE input_key IN ('hubMember', 'hubArchive')`);
  const expectHub = plan.hubTemplates.length + plan.hubTemplateNotes.filter((n) => n.includes("もうある")).length;
  if (hubTpl !== expectHub) mismatches.push(`職制ハブの手順: ${hubTpl}（予定 ${expectHub}）`);
  const { rows: flaggedBack } = await client.query(`SELECT id FROM hr_services WHERE default_on_join ORDER BY id`);
  const flaggedPlan = plan.defaultOnJoin.map((s) => s.id).sort((a, b) => a - b);
  if (JSON.stringify(flaggedBack.map((r) => r.id)) !== JSON.stringify(flaggedPlan)) mismatches.push("hr_services.default_on_join が予定と違います");
  const { rows: ssBack } = await client.query(`SELECT service_id, shokusei_id FROM hr_service_shokusei ORDER BY service_id, shokusei_id`);
  const ssPlan = [...plan.serviceShokusei].sort((a, b) => a.service_id - b.service_id || a.shokusei_id - b.shokusei_id);
  if (JSON.stringify(ssBack) !== JSON.stringify(ssPlan)) mismatches.push(`hr_service_shokusei が予定と違います（${ssBack.length} 行、予定 ${ssPlan.length}）`);
  if (after.hr_service_infra !== 0) mismatches.push(`hr_service_infra: ${after.hr_service_infra}（予定 0。つながりは画面で付けます）`);
  if ((await peopleFingerprint(client)) !== peopleBefore) mismatches.push("社員台帳（hr_people）が変わっています");
  return { after, mismatches };
}

// ───────── 本体 ─────────

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const sourceUrl = resolveUrl("SOURCE");
  const targetUrl = resolveUrl("TARGET");
  secrets.push(sourceUrl, targetUrl);
  if (connectionConfig(sourceUrl).connectionString === connectionConfig(targetUrl).connectionString) throw new Error("移し元と移し先が同じ DB です");

  const src = await readSource(sourceUrl);
  if (src.problems.length) {
    say(["ig-onoff の表が想定と違うので止めます:", ...src.problems.map((p) => `  ${p}`)].join("\n"));
    return 1;
  }

  const { client, schema } = await connect(targetUrl, "職制ハブ");
  try {
    const meta = await readTargetMeta(client, schema);
    if (meta.problems.length) {
      say(["職制ハブの表が想定と違うので止めます:", ...meta.problems.map((p) => `  ${p}`)].join("\n"));
      return 1;
    }
    const plan = planImport({ source: src.source, hubMembers: meta.hubMembers, shokusei: meta.shokusei, enumValues: meta.enumValues });
    const mode = args.apply ? "書き込み" : "確かめるだけ・何も書きません";
    say(renderReport({ sourceCounts: src.counts, plan, mode, sourceTimeZone: src.tz }));
    if (plan.problems.length) {
      say("\n問題があるので止めます（何も書いていません）。");
      return 1;
    }
    if (!args.apply) {
      const now = await countTargets(client);
      const notEmpty = Object.entries(now).filter(([, n]) => n > 0);
      say(notEmpty.length
        ? `\n注意: 職制ハブのマスタの表が空ではありません（${notEmpty.map(([t, n]) => `${t}=${n}`).join(", ")}）。このままでは --apply は止まります。`
        : "\n職制ハブのマスタの表は空です。--apply で移せます（社員台帳は触りません）。");
      say("確かめるだけなので、何も書いていません。");
      return 0;
    }

    await client.query("BEGIN");
    let result;
    try {
      result = await apply(client, plan);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
    if (result.mismatches.length) {
      await client.query("ROLLBACK");
      say(["\n書いた内容が予定と合わないので取り消しました（ROLLBACK）:", ...result.mismatches.map((m) => `  ${m}`)].join("\n"));
      return 1;
    }
    await client.query("COMMIT");
    say("\n-- 移しました（COMMIT）。職制ハブの行数 --");
    for (const [t, n] of Object.entries(result.after)) say(`  ${t.padEnd(22)} ${n}`);
    return 0;
  } finally {
    await client.end();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    const parts = [err?.message ?? String(err)];
    if (err?.table) parts.push(`表: ${err.table}`);
    if (err?.constraint) parts.push(`制約: ${err.constraint}`);
    if (err?.detail) parts.push(`詳細: ${err.detail}`);
    console.error(redact(`止めました: ${parts.join(" / ")}`, secrets));
    process.exitCode = 1;
  });
