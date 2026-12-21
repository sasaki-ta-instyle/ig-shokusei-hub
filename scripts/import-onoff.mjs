// ig-onoff の DB → 職制ハブの DB（hr_*）へ、一度だけ移すスクリプト（docs/onoff.md「データの移し方」）。
// 本番サーバの中だけで流す（手元にデータを持ってこない）。素の Node + pg で動く（release の node_modules を使う）。
//
//   cd /var/www/app/ig-shokusei-hub/current
//   SOURCE_ENV=/var/www/_shared/apps/crhr-ig-onoff.env TARGET_ENV=/var/www/_shared/apps/app-ig-shokusei-hub.env \
//     node scripts/import-onoff.mjs                       # 確かめるだけ（何も書かない）
//   … node scripts/import-onoff.mjs --apply               # 移す（1 トランザクション）
//   … node scripts/import-onoff.mjs --apply --grant-backoffice   # ＋ ig-onoff で有効な担当者に「労務・総務」の印
//
// 手元の試験では SOURCE_URL / TARGET_URL で接続文字列を直接渡せる（env ファイルより優先）。
// 接続文字列は画面に出さない（エラーの文面も伏せる）。
import pg from "pg";
import fs from "node:fs";
import {
  TABLES, MEMBER_MODEL, IGNORED_SOURCE_TABLES, checkSourceShape, checkTargetShape, connectionConfig, castOf, fingerprint, ident,
  parseEnvValue, planImport, redact, renderReport, selectExpr, targetColumns,
} from "./import-onoff-lib.mjs";

const secrets = [];
const say = (s) => console.log(redact(s, secrets));

function parseArgs(argv) {
  const known = new Set(["--apply", "--grant-backoffice"]);
  for (const a of argv) if (!known.has(a)) throw new Error(`知らない引数です: ${a}（使えるのは --apply / --grant-backoffice）`);
  return { apply: argv.includes("--apply"), grantBackoffice: argv.includes("--grant-backoffice") };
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
  // 雇用区分の履歴（マイグレーション 0038）が無ければ止める
  const { rows: [{ ok: hasEmployment }] } = await client.query(`SELECT to_regclass('employment_changes') IS NOT NULL AS ok`);
  if (!hasEmployment) {
    problems.push("職制ハブに employment_changes がありません（先にマイグレーション 0038 を流してください）");
    return { problems, enumValues, hubMembers: [] };
  }
  const { rows: hubMembers } = await client.query(
    `SELECT m.id, m.name, m.email, m.slack_user_id, m.is_backoffice, m.is_admin, m.archived_at IS NOT NULL AS archived,
            EXISTS (SELECT 1 FROM employment_changes e WHERE e.member_id = m.id) AS has_employment
       FROM members m ORDER BY m.id`,
  );
  return { problems, enumValues, hubMembers };
}

async function countTargets(client) {
  const out = {};
  for (const spec of TABLES) out[spec.table] = Number((await client.query(`SELECT count(*)::int AS n FROM ${ident(spec.table)}`)).rows[0].n);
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

async function apply(client, plan, grantBackoffice) {
  const tables = TABLES.map((s) => ident(s.table)).join(", ");
  // アプリが同時に書かないよう、移す間は hr_* を書き込み禁止にする（読むのは止めない）
  await client.query(`LOCK TABLE ${tables} IN SHARE ROW EXCLUSIVE MODE`);
  const before = await countTargets(client);
  const notEmpty = Object.entries(before).filter(([, n]) => n > 0);
  if (notEmpty.length) throw new Error(`職制ハブの hr_* が空ではないので止めます: ${notEmpty.map(([t, n]) => `${t}=${n}`).join(", ")}`);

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
  for (const s of plan.slackUpdates) {
    await client.query(`UPDATE members SET slack_user_id = $2 WHERE id = $1 AND slack_user_id IS NULL`, [s.memberId, s.slackUserId]);
  }
  if (grantBackoffice) {
    for (const b of plan.backoffice) await client.query(`UPDATE members SET is_backoffice = true WHERE id = $1`, [b.memberId]);
  }
  // 雇用区分（社員以外だけ）。計画のあとに行が足されていたら一意制約で止まり、全体を取り消す
  for (const e of plan.employment.inserts) {
    await client.query(
      `INSERT INTO employment_changes (member_id, effective_on, category, note, created_by) VALUES ($1, $2::date, $3::employment_category, $4, $5)`,
      [e.memberId, e.effectiveOn, e.category, e.note, plan.employment.recorder.id],
    );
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
  const { rows: [{ n: linked }] } = await client.query(`SELECT count(*)::int AS n FROM hr_people WHERE member_id IS NOT NULL`);
  if (linked !== plan.people.linked) mismatches.push(`hr_people.member_id: ${linked}（予定 ${plan.people.linked}）`);
  const { rows: [{ n: hubTpl }] } = await client.query(`SELECT count(*)::int AS n FROM hr_task_templates WHERE input_key IN ('hubMember', 'hubArchive')`);
  const expectHub = plan.hubTemplates.length + plan.hubTemplateNotes.filter((n) => n.includes("もうある")).length;
  if (hubTpl !== expectHub) mismatches.push(`職制ハブの手順: ${hubTpl}（予定 ${expectHub}）`);
  for (const s of plan.slackUpdates) {
    const { rows: [m] } = await client.query(`SELECT slack_user_id FROM members WHERE id = $1`, [s.memberId]);
    if (m?.slack_user_id !== s.slackUserId) mismatches.push(`members #${s.memberId} の Slack ID が入っていません`);
  }
  if (grantBackoffice) {
    for (const b of plan.backoffice) {
      const { rows: [m] } = await client.query(`SELECT is_backoffice FROM members WHERE id = $1`, [b.memberId]);
      if (!m?.is_backoffice) mismatches.push(`members #${b.memberId} に労務・総務の印が付いていません`);
    }
  }
  const { rows: [{ n: empMigrated }] } = await client.query(`SELECT count(*)::int AS n FROM employment_changes WHERE note LIKE 'ig-onoff から移行（%'`);
  if (empMigrated !== plan.employment.inserts.length) mismatches.push(`employment_changes（ig-onoff から移行）: ${empMigrated}（予定 ${plan.employment.inserts.length}）`);
  for (const e of plan.employment.inserts) {
    const { rows } = await client.query(
      `SELECT category::text AS category, note, created_by FROM employment_changes WHERE member_id = $1 AND effective_on = $2::date`,
      [e.memberId, e.effectiveOn],
    );
    const r = rows[0];
    if (rows.length !== 1 || r.category !== e.category || r.note !== e.note || r.created_by !== plan.employment.recorder.id) {
      mismatches.push(`employment_changes: members #${e.memberId} の雇用区分が予定と違います`);
    }
  }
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
    // 雇用区分の適用日に使う「今日」（日本時間）。入社日の無い社員だけに使う
    const todayJst = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    const plan = planImport({ source: src.source, hubMembers: meta.hubMembers, enumValues: meta.enumValues, grantBackoffice: args.grantBackoffice, today: todayJst });
    const mode = args.apply ? "書き込み" : "確かめるだけ・何も書きません";
    say(renderReport({ sourceCounts: src.counts, plan, mode, grantBackoffice: args.grantBackoffice, sourceTimeZone: src.tz }));
    if (plan.problems.length) {
      say("\n問題があるので止めます（何も書いていません）。");
      return 1;
    }
    if (!args.apply) {
      const now = await countTargets(client);
      const notEmpty = Object.entries(now).filter(([, n]) => n > 0);
      say(notEmpty.length
        ? `\n注意: 職制ハブの hr_* が空ではありません（${notEmpty.map(([t, n]) => `${t}=${n}`).join(", ")}）。このままでは --apply は止まります。`
        : "\n職制ハブの hr_* は空です。--apply で移せます。");
      say("確かめるだけなので、何も書いていません。");
      return 0;
    }

    await client.query("BEGIN");
    let result;
    try {
      result = await apply(client, plan, args.grantBackoffice);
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
    say(`  ${"employment_changes".padEnd(22)} ${plan.employment.inserts.length}（ig-onoff から移行した社員以外）`);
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
