// ig-onoff → 職制ハブ（hr_*）の一回限りの移行で使う、DB に触らない部品（import-onoff.mjs から使う。テストは tests/import-onoff.test.ts）。
// 移すのはマスタだけ（担当区分・担当者・サービス・手順ひな形・標準セット）。社員・アカウント・貸与物・案件・履歴・受付は移さない（手で入れる）。
// 表と列の対応・env ファイルの読み取り・接続文字列の伏せ字・担当者の照合・移す行の組み立て・報告の文面をここに置く。

/** 列の種類。src = ig-onoff 側で許す information_schema の型、dst = 職制ハブ側の型（INSERT のキャスト） */
export const KINDS = {
  int: { src: ["integer"], dst: "integer" },
  text: { src: ["text"], dst: "text" },
  bool: { src: ["boolean"], dst: "boolean" },
  // Prisma の DateTime（@db 指定なし）は timestamp(3) without time zone に UTC で入っている。職制ハブは timestamptz
  ts: { src: ["timestamp without time zone", "timestamp with time zone"], dst: "timestamptz" },
  date: { src: ["date"], dst: "date" },
  json: { src: ["jsonb", "json"], dst: "jsonb" },
  textarr: { src: ["ARRAY:_text"], dst: "text[]" },
  intarr: { src: ["ARRAY:_int4"], dst: "integer[]" },
  enum: { src: ["USER-DEFINED"], dst: null },
  member: { src: ["integer"], dst: "integer" },
};

const c = (src, dst, kind, extra = {}) => ({ src, dst, kind, ...extra });
const ts = (src, dst) => c(src, dst, "ts");

/**
 * Prisma のモデル → hr_* の表（移すのはマスタだけ）。並びは INSERT の順（外部キーの親が先）。
 * enum: [ig-onoff の enum 型, 職制ハブの enum 型]。ref: 同じ移行の中の親（存在を確かめる）。
 * member: ig-onoff の Member を職制ハブの members.id に置き換える列。fk = ig-onoff で外部キーあり（無い id は止める）。
 * extra: 職制ハブにだけある列（移行で値を決める）。
 */
export const TABLES = [
  {
    model: "Team",
    table: "hr_teams",
    cols: [c("id", "id", "int"), c("key", "key", "text"), c("name", "name", "text"), c("sortOrder", "sort_order", "int"), c("defaultAssigneeId", "default_assignee_id", "member", { fk: true })],
  },
  {
    model: "MemberTeam",
    table: "hr_team_members",
    key: ["memberId", "teamId"],
    cols: [c("memberId", "member_id", "member", { fk: true, dropRowIfUnmatched: true }), c("teamId", "team_id", "int", { ref: "Team" })],
  },
  {
    model: "Service",
    table: "hr_services",
    cols: [
      c("id", "id", "int"), c("name", "name", "text"), c("teamId", "team_id", "int", { ref: "Team" }), c("adminUrl", "admin_url", "text"), c("seatLimit", "seat_limit", "int"),
      c("fields", "fields", "json"), c("employments", "employments", "textarr"), c("companies", "companies", "textarr"), c("autoTasks", "auto_tasks", "bool"),
      c("renewalDate", "renewal_date", "date"), c("billing", "billing", "text"), c("unitPrice", "unit_price", "int"), c("fixedPrice", "fixed_price", "int"),
      c("checkedAt", "checked_at", "date"), c("checkedBy", "checked_by", "text"), c("note", "note", "text"), c("active", "active", "bool"), c("sortOrder", "sort_order", "int"),
      ts("createdAt", "created_at"), ts("updatedAt", "updated_at"),
    ],
    // 入社のときに最初から選ぶ（DEFAULT_ON_JOIN_NAMES の名前だけ true）
    extra: [{ dst: "default_on_join", kind: "bool" }],
  },
  {
    model: "TaskTemplate",
    table: "hr_task_templates",
    cols: [
      c("id", "id", "int"), c("kind", "kind", "enum", { enum: ["CaseKind", "hr_case_kind"] }), c("teamId", "team_id", "int", { ref: "Team" }), c("timing", "timing", "text"),
      c("category", "category", "text"), c("title", "title", "text"), c("doneCondition", "done_condition", "text"), c("anchor", "anchor", "enum", { enum: ["Anchor", "hr_anchor"] }),
      c("offsetDays", "offset_days", "int"), c("businessDays", "business_days", "bool"), c("employments", "employments", "textarr"), c("companies", "companies", "textarr"),
      c("inputKey", "input_key", "text"), c("serviceId", "service_id", "int", { ref: "Service" }), c("serviceAction", "service_action", "enum", { enum: ["ServiceAction", "hr_service_action"] }),
      c("note", "note", "text"), c("sortOrder", "sort_order", "int"), c("active", "active", "bool"), ts("createdAt", "created_at"), ts("updatedAt", "updated_at"),
    ],
  },
  {
    model: "AccountSet",
    table: "hr_account_sets",
    cols: [c("id", "id", "int"), c("name", "name", "text"), c("serviceIds", "service_ids", "intarr"), c("sortOrder", "sort_order", "int"), ts("createdAt", "created_at")],
  },
];

/** 移す前に空であることを確かめる表（移す表＋サービスのつながり）。社員台帳（hr_people）は見ない（メンバーから作った社員がいるため）。 */
export const TARGET_EMPTY_TABLES = [...TABLES.map((s) => s.table), "hr_service_infra", "hr_service_shokusei"];

/** 職制ハブの hr_* のうち、この移行では移さない表（人・アカウント・貸与物・案件・履歴・受付は手で入れる。つながりは画面で付ける）。 */
export const NOT_IMPORTED_HR_TABLES = [
  "hr_people", "hr_accounts", "hr_assets", "hr_cases", "hr_case_tasks", "hr_audit_logs", "hr_intake_links", "hr_intake_submissions", "hr_service_infra", "hr_service_shokusei",
];

/** 「入社のときに最初から選ぶ」を付けるサービス（ig-onoff の名前のまま。1 つでも無ければ止める）。 */
export const DEFAULT_ON_JOIN_NAMES = ["SmartHR", "Jinjer", "Sansan", "きぬ川"];

/** Dialpad（メビウス）にする職制（職制ハブの名前。1 つでも無ければ止める）。ほかのアーカイブしていない職制は Dialpad（INSTYLE / RSVP）。 */
export const MEBIUS_DIALPAD_SHOKUSEI = ["プロダクト", "CS", "CRM・本店", "新規・モール"];

/** 移さないが読むモデル（担当者の照合に使う） */
export const MEMBER_MODEL = {
  model: "Member",
  cols: [
    c("id", "id", "int"), c("email", "email", "text"), c("name", "name", "text"), c("role", "role", "enum", { enum: ["Role", null] }),
    c("slackUserId", "slack_user_id", "text"), c("active", "active", "bool"), ts("lastLoginAt", "last_login_at"), ts("createdAt", "created_at"),
  ],
};

/** ig-onoff の DB にあってよく、読まない表（人のデータは移さない） */
export const IGNORED_SOURCE_TABLES = ["_prisma_migrations", "Person", "Account", "Asset", "Case", "CaseTask", "AuditLog", "IntakeLink", "IntakeSubmission"];

/**
 * 職制ハブで足した手順（ig-onoff には無い）。db/onoff-seed-data.ts の HUB_TEMPLATES と同じ中身（テストで突き合わせる）。
 * 素の Node で動かすので TS から import できず、ここに写している。
 */
export const HUB_TEMPLATES = [
  {
    key: "j-hub-member", kind: "JOIN", team: "labor", timing: "3営業日前", anchor: "JOIN_DATE", offsetDays: -3, category: "職制ハブ", businessDays: true,
    title: "職制ハブに登録する", doneCondition: "メンバー作成", inputKey: "hubMember", note: "メールの @ より前が人のページの URL になります。役割・管理者・タレントは管理画面で",
  },
  {
    key: "l-hub-archive", kind: "LEAVE", team: "labor", timing: "退職日", anchor: "LEAVE_DATE", offsetDays: 0, category: "職制ハブ",
    title: "職制ハブのメンバーをアーカイブする", doneCondition: "アーカイブ", inputKey: "hubArchive", note: "上長になっている人がいるとアーカイブできません。先に上長を付け替えてください",
  },
];

// ───────── env ファイルと接続文字列 ─────────

/**
 * env ファイルの文字列から 1 つのキーの値を読む。`export KEY=...`・引用符・行末コメントに対応。
 * 無い・空・違う値で 2 回以上書かれている、は例外（値は例外の文面に入れない）。
 */
export function parseEnvValue(text, key) {
  const found = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m || m[1] !== key) continue;
    let v = m[2];
    const q = v[0];
    if (q === '"' || q === "'") {
      const end = v.indexOf(q, 1);
      if (end < 0) throw new Error(`${key}: 引用符が閉じていません`);
      v = v.slice(1, end);
      if (q === '"') v = v.replace(/\\n/g, "\n").replace(/\\"/g, '"');
    } else {
      v = v.replace(/\s+#.*$/, "").trim();
    }
    found.push(v);
  }
  if (found.length === 0) throw new Error(`${key} がありません`);
  if (new Set(found).size > 1) throw new Error(`${key} が違う値で ${found.length} 回書かれています`);
  if (!found[0]) throw new Error(`${key} が空です`);
  return found[0];
}

/** 文面から接続文字列・パスワードを伏せる。secrets は伏せたい値（接続文字列そのもの）の配列 */
export function redact(text, secrets = []) {
  let out = String(text ?? "");
  for (const s of secrets) {
    if (!s) continue;
    out = out.split(s).join("<redacted-url>");
    try {
      const u = new URL(s);
      if (u.password && u.password.length >= 3) {
        out = out.split(u.password).join("<redacted>");
        const dec = decodeURIComponent(u.password);
        if (dec.length >= 3) out = out.split(dec).join("<redacted>");
      }
    } catch {
      /* URL でなければ文字列ごと伏せるだけ */
    }
  }
  return out.replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, "<redacted-url>");
}

/**
 * Prisma 形式の接続文字列から pg に渡す設定を作る。`?schema=` は pg が読まないので外し、検索するスキーマとして返す。
 */
export function connectionConfig(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error("接続文字列が URL として読めません");
  }
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error("接続文字列が postgres:// ではありません");
  const schema = u.searchParams.get("schema") || "public";
  u.searchParams.delete("schema");
  // Prisma 専用の引数（pg が知らないもの）
  for (const k of ["connection_limit", "pool_timeout", "pgbouncer", "statement_cache_size", "socket_timeout", "connect_timeout"]) u.searchParams.delete(k);
  const isLocal = ["localhost", "127.0.0.1", "::1", "[::1]", ""].includes(u.hostname);
  return { connectionString: u.toString(), schema, ssl: isLocal ? undefined : { rejectUnauthorized: false } };
}

/** SQL の識別子を二重引用符で囲む */
export const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;

// ───────── 列の検証と SELECT 式 ─────────

/** information_schema.columns の 1 行 → KINDS.src と比べる文字列 */
export const srcTypeOf = (col) => (col.data_type === "ARRAY" ? `ARRAY:${col.udt_name}` : col.data_type);

/**
 * ig-onoff の表と列を確かめる。sourceCols: { [table]: [{ column_name, data_type, udt_name }] }
 * 足りない表・列、知らない表・列、型違いを problems に入れて返す（止めるかは呼び出し側）。
 */
export function checkSourceShape(sourceCols) {
  const problems = [];
  const specs = [...TABLES, MEMBER_MODEL];
  const known = new Set([...specs.map((s) => s.model), ...IGNORED_SOURCE_TABLES]);
  for (const t of Object.keys(sourceCols)) if (!known.has(t)) problems.push(`ig-onoff に知らない表があります: ${t}`);
  for (const spec of specs) {
    const cols = sourceCols[spec.model];
    if (!cols) {
      problems.push(`ig-onoff に表がありません: ${spec.model}`);
      continue;
    }
    const byName = new Map(cols.map((x) => [x.column_name, x]));
    for (const col of spec.cols) {
      const have = byName.get(col.src);
      if (!have) {
        problems.push(`${spec.model}.${col.src} がありません`);
        continue;
      }
      const t = srcTypeOf(have);
      if (!KINDS[col.kind].src.includes(t)) problems.push(`${spec.model}.${col.src} の型が想定外です（${t}）`);
      if (col.kind === "enum" && have.udt_name !== col.enum[0]) problems.push(`${spec.model}.${col.src} の enum が想定外です（${have.udt_name}）`);
    }
    const expected = new Set(spec.cols.map((x) => x.src));
    for (const x of cols) if (!expected.has(x.column_name)) problems.push(`${spec.model}.${x.column_name} は知らない列です（移し先がありません）`);
  }
  return problems;
}

/** 職制ハブの hr_* の列が想定どおりか。targetCols: { [table]: [{ column_name, data_type, udt_name }] } */
export function checkTargetShape(targetCols) {
  const problems = [];
  for (const spec of TABLES) {
    const cols = targetCols[spec.table];
    if (!cols) {
      problems.push(`職制ハブに表がありません: ${spec.table}（マイグレーション 0037 が流れていない？）`);
      continue;
    }
    const want = new Set([...spec.cols.map((x) => x.dst), ...(spec.extra ?? []).map((x) => x.dst)]);
    const have = new Set(cols.map((x) => x.column_name));
    for (const w of want) if (!have.has(w)) problems.push(`${spec.table}.${w} がありません`);
    for (const h of have) if (!want.has(h)) problems.push(`${spec.table}.${h} は移し元の無い列です（スクリプトの更新が要ります）`);
  }
  return problems;
}

const TS_FMT = `'YYYY-MM-DD"T"HH24:MI:SS.US'`;

/**
 * 値を「移すときの形」で取り出す SELECT 式。日時は UTC の ISO 文字列、日付は YYYY-MM-DD、JSON は jsonb の文字列、enum は文字列。
 * colType は information_schema の data_type（日時が tz なしなら値をそのまま UTC として読む）。
 */
export function selectExpr(column, kind, colType) {
  const q = ident(column);
  switch (kind) {
    case "ts":
      return colType === "timestamp with time zone"
        ? `to_char(${q} AT TIME ZONE 'UTC', ${TS_FMT}) || 'Z' AS ${q}`
        : `to_char(${q}, ${TS_FMT}) || 'Z' AS ${q}`;
    case "date":
      return `to_char(${q}, 'YYYY-MM-DD') AS ${q}`;
    case "json":
      return `${q}::jsonb::text AS ${q}`;
    case "enum":
      return `${q}::text AS ${q}`;
    default:
      return q;
  }
}

/** INSERT のプレースホルダのキャスト */
export function castOf(col) {
  if (col.kind === "enum") return col.enum[1];
  return KINDS[col.kind].dst;
}

// ───────── 照合と移す行 ─────────

const lower = (s) => (typeof s === "string" ? s.trim().toLowerCase() : "");

/**
 * ig-onoff の Member → 職制ハブの members（lower(email) で照合）。
 * 返り値: Map<ig-onoff の Member.id, { member, hub: 職制ハブのメンバー | null }>
 */
export function matchMembers(sourceMembers, hubMembers) {
  const byEmail = new Map();
  for (const h of hubMembers) if (lower(h.email)) byEmail.set(lower(h.email), h);
  const out = new Map();
  for (const m of sourceMembers) out.set(m.id, { member: m, hub: byEmail.get(lower(m.email)) ?? null });
  return out;
}

/** 1 行を比べるための文字列（移したあとの読み直しと突き合わせる） */
export function fingerprint(row, columns) {
  return JSON.stringify(columns.map((k) => row[k] ?? null));
}

/** 移す列の名前（職制ハブ側）。並びは INSERT と同じ */
export const targetColumns = (spec) => [...spec.cols.map((x) => x.dst), ...(spec.extra ?? []).map((x) => x.dst)];


/**
 * Dialpad の 2 つのサービス（名前が Dialpad で始まる）に、入社のときに選ぶ職制を割り当てる。
 *  メビウス：名前に「メビウス」を含むサービス ← MEBIUS_DIALPAD_SHOKUSEI（職制ハブの名前で照合。1 つでも無ければ問題）
 *  INSTYLE：もう 1 つのサービス ← アーカイブしていないほかの職制すべて
 * Dialpad がちょうど 2 つ（メビウス 1 つ）でなければ問題にする。shokusei はアーカイブしていない職制 [{ id, name }]。
 */
export function planDialpad(services, shokusei) {
  const problems = [];
  const dialpads = services.filter((s) => typeof s.name === "string" && s.name.startsWith("Dialpad"));
  const mebius = dialpads.filter((s) => s.name.includes("メビウス"));
  const instyle = dialpads.filter((s) => !s.name.includes("メビウス"));
  if (mebius.length !== 1 || instyle.length !== 1) {
    problems.push(`Dialpad のサービスが想定と違います（メビウス ${mebius.length}・それ以外 ${instyle.length}。どちらも 1 つのはず）: ${dialpads.map((s) => s.name).join("・") || "なし"}`);
  }
  const byName = new Map();
  for (const k of shokusei) byName.set(k.name, [...(byName.get(k.name) ?? []), k]);
  const mebiusShokusei = [];
  for (const name of MEBIUS_DIALPAD_SHOKUSEI) {
    const hits = byName.get(name) ?? [];
    if (hits.length !== 1) problems.push(`職制「${name}」が職制ハブに${hits.length ? " 2 つ以上あります" : "ありません"}（Dialpad（メビウス）に割り当てられません）`);
    else mebiusShokusei.push(hits[0]);
  }
  const mebiusIds = new Set(mebiusShokusei.map((k) => k.id));
  const instyleShokusei = shokusei.filter((k) => !mebiusIds.has(k.id));
  if (problems.length) return { problems, mebius: null, instyle: null, rows: [] };
  const rows = [
    ...mebiusShokusei.map((k) => ({ service_id: mebius[0].id, shokusei_id: k.id })),
    ...instyleShokusei.map((k) => ({ service_id: instyle[0].id, shokusei_id: k.id })),
  ];
  return {
    problems,
    mebius: { serviceId: mebius[0].id, name: mebius[0].name, shokusei: mebiusShokusei },
    instyle: { serviceId: instyle[0].id, name: instyle[0].name, shokusei: instyleShokusei },
    rows,
  };
}

/**
 * 移す行を組み立てる（DB に触らない）。
 *  source: { [model]: 行の配列 }（selectExpr の形の値。Member も含む）
 *  hubMembers: [{ id, name, email, archived }]
 *  shokusei: 職制ハブのアーカイブしていない職制 [{ id, name }]
 *  enumValues: { [hr の enum 型]: 値の配列 }
 * 返り値の problems が 1 つでもあれば移さない。
 */
export function planImport({ source, hubMembers, shokusei = /** @type {{ id: number, name: string }[]} */ ([]), enumValues }) {
  const problems = [];
  const warnings = [];
  /** @type {Record<string, Record<string, unknown>[]>} */
  const rows = {};
  const memberMatch = matchMembers(source.Member ?? [], hubMembers);
  const ids = {};
  for (const spec of TABLES) if (!spec.key) ids[spec.model] = new Set((source[spec.model] ?? []).map((r) => r.id));

  // 担当者（Member）を参照している列ごとの、職制ハブに合わない参照
  const unmatchedCount = new Map();
  const noteUnmatched = (label, sourceMemberId) => {
    const name = memberMatch.get(sourceMemberId)?.member.name ?? `（ig-onoff に無い Member id ${sourceMemberId}）`;
    const k = `${label}\u0000${name}`;
    unmatchedCount.set(k, (unmatchedCount.get(k) ?? 0) + 1);
  };

  // 入社のときに最初から選ぶ
  const services = source.Service ?? [];
  const flagged = new Set();
  const defaultOnJoinMissing = [];
  for (const name of DEFAULT_ON_JOIN_NAMES) {
    const hits = services.filter((s) => s.name === name);
    if (hits.length === 1) flagged.add(hits[0].id);
    else defaultOnJoinMissing.push(name);
  }
  if (defaultOnJoinMissing.length) problems.push(`「入社のときに最初から選ぶ」にするサービスが ig-onoff にありません: ${defaultOnJoinMissing.join("・")}`);

  for (const spec of TABLES) {
    const out = [];
    const seen = new Set();
    for (const r of source[spec.model] ?? []) {
      const row = {};
      let drop = false;
      for (const col of spec.cols) {
        let v = r[col.src];
        if (v === undefined) {
          problems.push(`${spec.model} の行に ${col.src} がありません`);
          v = null;
        }
        if (col.kind === "enum" && v !== null) {
          const allowed = enumValues[col.enum[1]];
          if (!allowed) problems.push(`職制ハブに enum ${col.enum[1]} がありません`);
          else if (!allowed.includes(v)) problems.push(`${spec.model}.${col.src} = ${JSON.stringify(v)} は ${col.enum[1]} にない値です（id ${r.id ?? "-"}）`);
        }
        if (col.ref && v !== null && !ids[col.ref].has(v)) problems.push(`${spec.model}.${col.src} = ${v} の ${col.ref} がありません（id ${r.id ?? "-"}）`);
        if (col.kind === "member" && v !== null) {
          const m = memberMatch.get(v);
          if (!m && col.fk) problems.push(`${spec.model}.${col.src} = ${v} の Member がありません`);
          const label = `${spec.table}.${col.dst}`;
          if (m?.hub) v = m.hub.id;
          else {
            noteUnmatched(label, v);
            if (col.dropRowIfUnmatched) drop = true;
            v = null;
          }
        }
        row[col.dst] = v;
      }
      if (spec.model === "Service") row.default_on_join = flagged.has(r.id);
      if (spec.model === "AccountSet") {
        for (const sid of Array.isArray(r.serviceIds) ? r.serviceIds : []) if (!ids.Service.has(sid)) problems.push(`AccountSet.serviceIds = ${sid} の Service がありません（id ${r.id}）`);
      }
      if (drop) continue;
      if (spec.key) {
        const k = targetColumns(spec).map((x) => row[x]).join(":");
        if (seen.has(k)) {
          warnings.push(`${spec.table}: 同じ組（${k}）が重なったので 1 行にしました（ig-onoff の別アカウントが同じメンバーに合った）`);
          continue;
        }
        seen.add(k);
      }
      out.push(row);
    }
    rows[spec.table] = out;
  }
  const unmatchedRefs = [];
  for (const [k, count] of unmatchedCount) {
    const [column, memberName] = k.split("\u0000");
    unmatchedRefs.push({ column, memberName, count });
  }
  unmatchedRefs.sort((a, b) => a.column.localeCompare(b.column) || a.memberName.localeCompare(b.memberName));

  // Dialpad の職制
  const dialpad = planDialpad(services, shokusei);
  problems.push(...dialpad.problems);

  // 職制ハブの手順（hubMember / hubArchive）
  const hubTemplates = [];
  const hubTemplateNotes = [];
  const labor = (source.Team ?? []).find((t) => t.key === "labor");
  const templates = source.TaskTemplate ?? [];
  const maxSort = templates.reduce((m, t) => Math.max(m, t.sortOrder ?? 0), 0);
  HUB_TEMPLATES.forEach((t, i) => {
    if (templates.some((x) => x.inputKey === t.inputKey)) {
      hubTemplateNotes.push(`${t.inputKey}: ig-onoff にもうあるので足さない`);
      return;
    }
    if (!labor) {
      hubTemplateNotes.push(`${t.inputKey}: 担当区分 labor（労務）が無いので足さない（管理画面で作ってから手順を足してください）`);
      return;
    }
    hubTemplates.push({
      kind: t.kind, team_id: labor.id, timing: t.timing, category: t.category ?? null, title: t.title, done_condition: t.doneCondition ?? null,
      anchor: t.anchor, offset_days: t.offsetDays, business_days: t.businessDays ?? false, employments: [], companies: [],
      input_key: t.inputKey, note: t.note ?? null, sort_order: maxSort + (i + 1) * 10, active: true,
    });
  });

  // 日時のずれの目安：作成が更新より 1 分以上あと（Prisma は UTC で入れるので、DB の既定 now() が混ざると起きる）
  const tsSkew = {};
  for (const spec of TABLES) {
    if (!spec.cols.some((x) => x.src === "updatedAt")) continue;
    const n = (source[spec.model] ?? []).filter((r) => r.createdAt && r.updatedAt && Date.parse(r.createdAt) - Date.parse(r.updatedAt) > 60_000).length;
    if (n) tsSkew[spec.table] = n;
  }
  if (Object.keys(tsSkew).length) warnings.push(`作成日時が更新日時より後の行があります（タイムゾーンのずれの疑い）: ${JSON.stringify(tsSkew)}`);

  return {
    problems,
    warnings,
    rows,
    memberMatch: [...memberMatch.values()].map(({ member, hub }) => ({ name: member.name, role: member.role, active: member.active, hubId: hub?.id ?? null, hubName: hub?.name ?? null, hubArchived: !!hub?.archived })),
    unmatchedRefs,
    services: services.map((s) => ({ id: s.id, name: s.name, active: s.active, defaultOnJoin: flagged.has(s.id) })),
    defaultOnJoin: services.filter((s) => flagged.has(s.id)).map((s) => ({ id: s.id, name: s.name })),
    dialpad: { mebius: dialpad.mebius, instyle: dialpad.instyle },
    serviceShokusei: dialpad.rows,
    hubTemplates,
    hubTemplateNotes,
  };
}

/** 報告の文面（名前と件数だけ。メール・中身は出さない） */
export function renderReport({ sourceCounts, plan, mode, sourceTimeZone }) {
  const L = [];
  L.push(`== ig-onoff → 職制ハブ マスタの移行（${mode}） ==`);
  L.push("社員・アカウント・貸与物・案件・変更履歴・受付は移しません（手で入れます）。");
  if (sourceTimeZone) L.push(`ig-onoff の DB の TimeZone: ${sourceTimeZone}（日時は UTC のまま移します）`);
  L.push("", "-- ig-onoff の行数 --");
  for (const [k, v] of Object.entries(sourceCounts)) L.push(`  ${k.padEnd(18)} ${v}`);
  L.push("", "-- 職制ハブに入れる行数 --");
  for (const spec of TABLES) {
    const n = plan.rows[spec.table].length;
    const extra = spec.table === "hr_task_templates" && plan.hubTemplates.length ? ` ＋ 職制ハブの手順 ${plan.hubTemplates.length}` : "";
    const dropped = spec.key ? `（ig-onoff ${sourceCounts[spec.model] ?? 0} 行のうち、職制ハブのメンバーに合わない・重なりを除いた分）` : "";
    L.push(`  ${spec.table.padEnd(22)} ${n}${extra}${dropped}`);
  }
  L.push(`  ${"hr_service_shokusei".padEnd(22)} ${plan.serviceShokusei.length}（Dialpad の職制）`);
  L.push("", "-- 担当者（ig-onoff の Member → 職制ハブのメンバー） --");
  for (const m of plan.memberMatch) {
    const st = `${m.role ?? "-"}${m.active ? "" : "・無効"}`;
    L.push(`  ${m.name}（${st}） → ${m.hubId ? `#${m.hubId} ${m.hubName}${m.hubArchived ? "（アーカイブ済み）" : ""}` : "UNMATCHED"}`);
  }
  const matched = plan.memberMatch.filter((m) => m.hubId).length;
  L.push(`  合う ${matched} / 合わない ${plan.memberMatch.length - matched}`);
  if (plan.unmatchedRefs.length) {
    L.push("", "-- 合わない担当者を参照していた列（担当なし＝null にする。hr_team_members は行を入れない） --");
    for (const u of plan.unmatchedRefs) L.push(`  ${u.column}: ${u.memberName} × ${u.count}`);
  }
  L.push("", "-- 入社のときに最初から選ぶ（default_on_join） --");
  L.push(`  付ける: ${plan.defaultOnJoin.map((s) => s.name).join("・") || "なし"}`);
  L.push("", "-- Dialpad（主な職制で選ぶ。移したあとサービスの画面で変えられます） --");
  for (const d of [plan.dialpad.mebius, plan.dialpad.instyle]) {
    if (d) L.push(`  ${d.name}（職制を選ぶ）: ${d.shokusei.map((k) => k.name).join("・") || "なし"}`);
  }
  L.push("", "-- ig-onoff のサービス（職制ハブのインフラとのつながりは、移したあとサービスの画面で付けます） --");
  for (const s of plan.services) L.push(`  #${s.id} ${s.name}${s.active ? "" : "（使っていない）"}${s.defaultOnJoin ? "（入社のときに最初から選ぶ）" : ""}`);
  L.push("", "-- 職制ハブの手順（hubMember / hubArchive） --");
  if (plan.hubTemplates.length) L.push(`  足す: ${plan.hubTemplates.map((t) => t.input_key).join("・")}`);
  for (const n of plan.hubTemplateNotes) L.push(`  ${n}`);
  if (plan.warnings.length) {
    L.push("", "-- 注意 --");
    for (const w of plan.warnings) L.push(`  ${w}`);
  }
  L.push("", plan.problems.length ? `-- 問題 ${plan.problems.length} 件（移しません） --` : "-- 問題なし --");
  for (const p of plan.problems.slice(0, 50)) L.push(`  ${p}`);
  if (plan.problems.length > 50) L.push(`  …ほか ${plan.problems.length - 50} 件`);
  return L.join("\n");
}
