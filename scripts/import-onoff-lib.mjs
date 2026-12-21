// ig-onoff → 職制ハブ（hr_*）の一回限りの移行で使う、DB に触らない部品（import-onoff.mjs から使う。テストは tests/import-onoff.test.ts）。
// 表と列の対応・env ファイルの読み取り・接続文字列の伏せ字・メンバーの照合・移す行の組み立て・報告の文面をここに置く。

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
 * Prisma のモデル → hr_* の表。並びは INSERT の順（外部キーの親が先）。
 * enum: [ig-onoff の enum 型, 職制ハブの enum 型]。ref: 同じ移行の中の親（存在を確かめる）。
 * member: ig-onoff の Member を職制ハブの members.id に置き換える列。fk = ig-onoff で外部キーあり（無い id は止める）。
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
    model: "Person",
    table: "hr_people",
    cols: [
      c("id", "id", "int"), c("name", "name", "text"), c("nameKana", "name_kana", "text"), c("email", "email", "text"), c("emails", "emails", "textarr"),
      c("company", "company", "text"), c("department", "department", "text"), c("employment", "employment", "text"), c("employeeNo", "employee_no", "text"),
      c("status", "status", "enum", { enum: ["PersonStatus", "hr_person_status"] }), c("joinDate", "join_date", "date"), c("leaveDate", "leave_date", "date"),
      c("note", "note", "text"), ts("createdAt", "created_at"), ts("updatedAt", "updated_at"),
    ],
    // 職制ハブにだけある列（メールで照合して入れる）
    extra: [{ dst: "member_id", kind: "int" }],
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
  },
  {
    model: "Account",
    table: "hr_accounts",
    cols: [
      c("id", "id", "int"), c("serviceId", "service_id", "int", { ref: "Service" }), c("personId", "person_id", "int", { ref: "Person" }), c("displayName", "display_name", "text"),
      c("loginId", "login_id", "text"), c("status", "status", "enum", { enum: ["AccountStatus", "hr_account_status"] }), c("startedAt", "started_at", "date"), c("endedAt", "ended_at", "date"),
      c("attrs", "attrs", "json"), c("note", "note", "text"), c("createdByTaskId", "created_by_task_id", "int"), c("deletedByTaskId", "deleted_by_task_id", "int"),
      ts("createdAt", "created_at"), ts("updatedAt", "updated_at"),
    ],
  },
  {
    model: "Asset",
    table: "hr_assets",
    cols: [
      c("id", "id", "int"), c("category", "category", "text"), c("assetNo", "asset_no", "text"), c("status", "status", "text"), c("name", "name", "text"), c("spec", "spec", "text"),
      c("personId", "person_id", "int", { ref: "Person" }), c("holder", "holder", "text"), c("place", "place", "text"), c("phone", "phone", "text"), c("attrs", "attrs", "json"),
      c("note", "note", "text"), ts("createdAt", "created_at"), ts("updatedAt", "updated_at"),
    ],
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
    model: "Case",
    table: "hr_cases",
    cols: [
      c("id", "id", "int"), c("kind", "kind", "enum", { enum: ["CaseKind", "hr_case_kind"] }), c("personId", "person_id", "int", { ref: "Person" }), c("name", "name", "text"),
      c("nameKana", "name_kana", "text"), c("nameRoman", "name_roman", "text"), c("company", "company", "text"), c("department", "department", "text"),
      c("employment", "employment", "text"), c("color", "color", "text"), c("joinDate", "join_date", "date"), c("lastWorkDate", "last_work_date", "date"),
      c("leaveDate", "leave_date", "date"), c("status", "status", "enum", { enum: ["CaseStatus", "hr_case_status"] }), c("note", "note", "text"),
      c("intakeToken", "intake_token", "text"), ts("intakeSubmittedAt", "intake_submitted_at"), c("intakeBy", "intake_by", "text"), c("intakeNote", "intake_note", "text"),
      c("email", "email", "text"), c("dialpad", "dialpad", "text"), c("pcAssetNo", "pc_asset_no", "text"), c("jinjer", "jinjer", "json"),
      c("createdById", "created_by_id", "member", { fk: true }), ts("createdAt", "created_at"), ts("updatedAt", "updated_at"),
    ],
  },
  {
    model: "CaseTask",
    table: "hr_case_tasks",
    cols: [
      c("id", "id", "int"), c("caseId", "case_id", "int", { ref: "Case" }), c("templateId", "template_id", "int", { ref: "TaskTemplate" }), c("teamId", "team_id", "int", { ref: "Team" }),
      c("timing", "timing", "text"), c("category", "category", "text"), c("title", "title", "text"), c("doneCondition", "done_condition", "text"),
      c("anchor", "anchor", "enum", { enum: ["Anchor", "hr_anchor"] }), c("offsetDays", "offset_days", "int"), c("businessDays", "business_days", "bool"), c("inputKey", "input_key", "text"),
      c("serviceId", "service_id", "int", { ref: "Service" }), c("serviceAction", "service_action", "enum", { enum: ["ServiceAction", "hr_service_action"] }), c("sortOrder", "sort_order", "int"),
      c("dueDate", "due_date", "date"), c("dueOverridden", "due_overridden", "bool"), c("assigneeId", "assignee_id", "member", { fk: true }),
      c("status", "status", "enum", { enum: ["TaskStatus", "hr_task_status"] }), c("note", "note", "text"), ts("doneAt", "done_at"), c("doneById", "done_by_id", "member", { fk: true }),
      ts("createdAt", "created_at"), ts("updatedAt", "updated_at"),
    ],
  },
  {
    model: "AccountSet",
    table: "hr_account_sets",
    cols: [c("id", "id", "int"), c("name", "name", "text"), c("serviceIds", "service_ids", "intarr"), c("sortOrder", "sort_order", "int"), ts("createdAt", "created_at")],
  },
  {
    model: "AuditLog",
    table: "hr_audit_logs",
    cols: [
      c("id", "id", "int"), ts("at", "at"), c("actorId", "actor_id", "member"), c("actorName", "actor_name", "text"), c("entity", "entity", "text"), c("entityId", "entity_id", "int"),
      c("personId", "person_id", "int"), c("serviceId", "service_id", "int"), c("action", "action", "text"), c("summary", "summary", "text"),
    ],
  },
  {
    model: "IntakeLink",
    table: "hr_intake_links",
    cols: [c("id", "id", "int"), c("token", "token", "text"), c("label", "label", "text"), c("active", "active", "bool"), ts("createdAt", "created_at")],
  },
  {
    model: "IntakeSubmission",
    table: "hr_intake_submissions",
    cols: [
      c("id", "id", "int"), c("linkId", "link_id", "int", { ref: "IntakeLink" }), c("requestToken", "request_token", "text"), ts("requestedAt", "requested_at"),
      c("requestedBy", "requested_by", "text"), ts("submittedAt", "submitted_at"), c("submitterName", "submitter_name", "text"), c("name", "name", "text"),
      c("joinDate", "join_date", "date"), c("data", "data", "json"), c("status", "status", "enum", { enum: ["IntakeStatus", "hr_intake_status"] }),
      c("caseId", "case_id", "int", { ref: "Case" }), ts("handledAt", "handled_at"), c("handledById", "handled_by_id", "member"),
    ],
  },
];

/** 移さないが読むモデル（担当者の照合に使う） */
export const MEMBER_MODEL = {
  model: "Member",
  cols: [
    c("id", "id", "int"), c("email", "email", "text"), c("name", "name", "text"), c("role", "role", "enum", { enum: ["Role", null] }),
    c("slackUserId", "slack_user_id", "text"), c("active", "active", "bool"), ts("lastLoginAt", "last_login_at"), ts("createdAt", "created_at"),
  ],
};

/** ig-onoff の DB にあってよい、モデル以外の表 */
export const IGNORED_SOURCE_TABLES = ["_prisma_migrations"];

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

/**
 * 入退社の雇用区分 → 職制ハブの雇用区分（employment_changes.category）。lib/onoff/options.ts の EMPLOYMENT_CATEGORY の写し
 * （.mjs から TS を読めないため。テストで一致を確かめる）。
 */
export const EMPLOYMENT_CATEGORY = {
  正社員: "employee",
  契約社員: "employee",
  管理監督者: "employee",
  アルバイト週5日: "non_employee",
  アルバイト週4日: "non_employee",
  アルバイト週3日: "non_employee",
  アルバイト週2日: "non_employee",
  アルバイト週1日: "non_employee",
  派遣: "non_employee",
  業務委託: "non_employee",
};

/** 雇用区分を決める。表に無い値（古い値・空）は null（取り込みは止めず、報告に出す）。 */
export function employmentCategoryOf(employment) {
  return typeof employment === "string" && Object.hasOwn(EMPLOYMENT_CATEGORY, employment) ? EMPLOYMENT_CATEGORY[employment] : null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * ひも付く社員（member_id あり）の雇用区分の行。社員以外だけ入れる（社員は行なしが既定）。
 * - 適用日 = Person.joinDate、無ければ today（日本時間の取り込み日）
 * - そのメンバーに雇用区分の行がもう 1 つでもあれば入れない（skippedExisting）
 * - 決められない値は入れない（undecidable。名前だけ）
 * - 記録者（created_by）は、アーカイブしていない管理者のうち id が一番小さい人
 */
export function planEmployment({ people, links, hubMembers, today }) {
  const hubById = new Map(hubMembers.map((h) => [h.id, h]));
  const inserts = [];
  const skippedExisting = [];
  const undecidable = [];
  const problems = [];
  for (const p of people) {
    const memberId = links.get(p.id);
    if (memberId === undefined) continue;
    const category = employmentCategoryOf(p.employment);
    if (category === null) {
      undecidable.push(p.name);
      continue;
    }
    if (category === "employee") continue;
    const hub = hubById.get(memberId);
    if (hub?.has_employment) {
      skippedExisting.push(p.name);
      continue;
    }
    const effectiveOn = p.joinDate ?? today;
    if (typeof effectiveOn !== "string" || !ISO_DATE.test(effectiveOn)) {
      problems.push(`雇用区分の適用日が決められません（社員 #${p.id}）`);
      continue;
    }
    inserts.push({ memberId, name: p.name, category, effectiveOn, note: `ig-onoff から移行（${p.employment}）` });
  }
  const recorder = hubMembers.filter((h) => h.is_admin && !h.archived).sort((a, b) => a.id - b.id)[0] ?? null;
  if (inserts.length && !recorder) problems.push("雇用区分を記録する管理者（アーカイブしていない is_admin）が職制ハブにいません");
  return { inserts, skippedExisting, undecidable, recorder: recorder ? { id: recorder.id, name: recorder.name } : null, problems };
}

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

/** 社員の照合用アドレス（主なアドレス＋emails、小文字・重複なし） */
export function personEmails(p) {
  const all = [p.email, ...(Array.isArray(p.emails) ? p.emails : [])].map(lower).filter(Boolean);
  return [...new Set(all)];
}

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

/**
 * 社員 → 職制ハブのメンバー。アドレスのどれかがちょうど 1 人のメンバーに合い、そのメンバーをほかの社員が取っていないときだけ付ける。
 * 2 人以上に合う・ほかの社員と取り合う、は付けずに ambiguous に入れる（労務が画面で付ける）。
 */
export function linkPeople(people, hubMembers) {
  const byEmail = new Map();
  for (const h of hubMembers) if (lower(h.email)) byEmail.set(lower(h.email), h);
  const candidate = new Map(); // person.id → hub member
  const ambiguous = [];
  for (const p of people) {
    const hits = [...new Map(personEmails(p).map((e) => byEmail.get(e)).filter(Boolean).map((h) => [h.id, h])).values()];
    if (hits.length === 1) candidate.set(p.id, hits[0]);
    else if (hits.length > 1) ambiguous.push({ personId: p.id, personName: p.name, reason: "multiple-members", members: hits.map((h) => h.name) });
  }
  const takers = new Map(); // hub member id → [person]
  for (const p of people) {
    const h = candidate.get(p.id);
    if (h) takers.set(h.id, [...(takers.get(h.id) ?? []), p]);
  }
  const links = new Map(); // person.id → hub member id
  for (const [hubId, ps] of takers) {
    if (ps.length === 1) links.set(ps[0].id, hubId);
    else {
      const h = candidate.get(ps[0].id);
      for (const p of ps) ambiguous.push({ personId: p.id, personName: p.name, reason: "shared-member", members: [h.name] });
    }
  }
  return { links, ambiguous: ambiguous.sort((a, b) => a.personId - b.personId) };
}

/** 1 行を比べるための文字列（移したあとの読み直しと突き合わせる） */
export function fingerprint(row, columns) {
  return JSON.stringify(columns.map((k) => row[k] ?? null));
}

/** 移す列の名前（職制ハブ側）。並びは INSERT と同じ */
export const targetColumns = (spec) => [...spec.cols.map((x) => x.dst), ...(spec.extra ?? []).map((x) => x.dst)];

/**
 * 移す行を組み立てる（DB に触らない）。
 *  source: { [model]: 行の配列 }（selectExpr の形の値。Member も含む）
 *  hubMembers: [{ id, name, email, slack_user_id, is_backoffice, archived }]
 *  enumValues: { [hr の enum 型]: 値の配列 }
 * 返り値の problems が 1 つでもあれば移さない。
 */
export function planImport({ source, hubMembers, enumValues, grantBackoffice = false, today = /** @type {string | null} */ (null) }) {
  const problems = [];
  const warnings = [];
  /** @type {Record<string, Record<string, unknown>[]>} */
  const rows = {};
  const memberMatch = matchMembers(source.Member ?? [], hubMembers);
  const ids = {};
  for (const spec of TABLES) if (!spec.key) ids[spec.model] = new Set((source[spec.model] ?? []).map((r) => r.id));

  // 担当者（Member）を参照している列ごとの、職制ハブに合わない参照
  const unmatchedRefs = []; // { column, memberName, count }
  const unmatchedCount = new Map();
  const noteUnmatched = (label, sourceMemberId) => {
    const name = memberMatch.get(sourceMemberId)?.member.name ?? `（ig-onoff に無い Member id ${sourceMemberId}）`;
    const k = `${label}\u0000${name}`;
    unmatchedCount.set(k, (unmatchedCount.get(k) ?? 0) + 1);
  };

  const { links, ambiguous } = linkPeople(source.Person ?? [], hubMembers);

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
      if (spec.model === "Person") row.member_id = links.get(r.id) ?? null;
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
  for (const [k, count] of unmatchedCount) {
    const [column, memberName] = k.split("\u0000");
    unmatchedRefs.push({ column, memberName, count });
  }
  unmatchedRefs.sort((a, b) => a.column.localeCompare(b.column) || a.memberName.localeCompare(b.memberName));

  // Slack の ID（職制ハブ側が空のときだけ入れる）
  const slack = [];
  const slackConflicts = [];
  for (const { member, hub } of memberMatch.values()) {
    if (!hub || !member.slackUserId) continue;
    if (!hub.slack_user_id) slack.push({ memberId: hub.id, name: hub.name, slackUserId: member.slackUserId });
    else if (hub.slack_user_id !== member.slackUserId) slackConflicts.push(hub.name);
  }
  // 同じメンバーに 2 つの ig-onoff アカウントが合い、Slack が食い違うときは入れない
  const slackByMember = new Map();
  for (const s of slack) slackByMember.set(s.memberId, [...(slackByMember.get(s.memberId) ?? []), s]);
  const slackUpdates = [];
  for (const list of slackByMember.values()) {
    if (new Set(list.map((s) => s.slackUserId)).size === 1) slackUpdates.push(list[0]);
    else slackConflicts.push(list[0].name);
  }

  // 「労務・総務」の印（--grant-backoffice）
  const backoffice = [];
  const backofficeSkipped = [];
  for (const { member, hub } of memberMatch.values()) {
    if (!hub || !member.active) continue;
    if (hub.archived) backofficeSkipped.push(`${hub.name}（アーカイブ済み）`);
    else if (!hub.is_backoffice && !backoffice.some((b) => b.memberId === hub.id)) backoffice.push({ memberId: hub.id, name: hub.name });
  }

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

  // 職制ハブの雇用区分（ひも付く社員のうち社員以外）
  const employment = planEmployment({ people: source.Person ?? [], links, hubMembers, today });
  problems.push(...employment.problems);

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
    people: { total: (source.Person ?? []).length, linked: links.size, ambiguous },
    slackUpdates,
    slackConflicts: [...new Set(slackConflicts)],
    backoffice: grantBackoffice ? backoffice : [],
    backofficeCandidates: backoffice,
    backofficeSkipped,
    hubTemplates,
    hubTemplateNotes,
    employment: { inserts: employment.inserts, skippedExisting: employment.skippedExisting, undecidable: employment.undecidable, recorder: employment.recorder },
  };
}

/** 報告の文面（名前と件数だけ。メール・中身は出さない） */
export function renderReport({ sourceCounts, plan, mode, grantBackoffice, sourceTimeZone }) {
  const L = [];
  L.push(`== ig-onoff → 職制ハブ 移行（${mode}） ==`);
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
  L.push("", "-- 社員台帳（hr_people.member_id） --");
  L.push(`  社員 ${plan.people.total} 人のうち、職制ハブのメンバーにひも付ける ${plan.people.linked} 人`);
  if (plan.people.ambiguous.length) {
    L.push(`  付けない（候補があいまい） ${plan.people.ambiguous.length} 人:`);
    for (const a of plan.people.ambiguous) {
      const why = a.reason === "multiple-members" ? `アドレスが複数のメンバーに合う: ${a.members.join("・")}` : `同じメンバー（${a.members[0]}）にほかの社員も合う`;
      L.push(`    #${a.personId} ${a.personName} — ${why}`);
    }
  }
  L.push("", "-- Slack の ID --");
  L.push(`  職制ハブ側が空なので入れる: ${plan.slackUpdates.length} 人${plan.slackUpdates.length ? `（${plan.slackUpdates.map((s) => s.name).join("・")}）` : ""}`);
  if (plan.slackConflicts.length) L.push(`  食い違うので変えない: ${plan.slackConflicts.join("・")}`);
  L.push("", "-- 労務・総務の印（is_backoffice） --");
  const names = plan.backofficeCandidates.map((b) => b.name).join("・") || "なし";
  L.push(grantBackoffice ? `  付ける: ${names}` : `  付けない（--grant-backoffice で付く人: ${names}）`);
  if (plan.backofficeSkipped.length) L.push(`  付けない: ${plan.backofficeSkipped.join("・")}`);
  L.push("", "-- 職制ハブの手順（hubMember / hubArchive） --");
  if (plan.hubTemplates.length) L.push(`  足す: ${plan.hubTemplates.map((t) => t.input_key).join("・")}`);
  for (const n of plan.hubTemplateNotes) L.push(`  ${n}`);
  const emp = plan.employment;
  L.push("", "-- 職制ハブの雇用区分（ひも付く社員のうち社員以外。社員は行を入れない） --");
  L.push(`  入れる: ${emp.inserts.length} 人${emp.recorder && emp.inserts.length ? `（記録者 ${emp.recorder.name}）` : ""}`);
  for (const e of emp.inserts) L.push(`    ${e.name} → ${e.category === "non_employee" ? "社員以外" : "社員"}（${e.effectiveOn} から）`);
  if (emp.skippedExisting.length) L.push(`  入れない（雇用区分の行がもうある）: ${emp.skippedExisting.join("・")}`);
  if (emp.undecidable.length) L.push(`  雇用区分を決められない（入れない。移したあと社員のページで記録）: ${emp.undecidable.join("・")}`);
  if (plan.warnings.length) {
    L.push("", "-- 注意 --");
    for (const w of plan.warnings) L.push(`  ${w}`);
  }
  L.push("", plan.problems.length ? `-- 問題 ${plan.problems.length} 件（移しません） --` : "-- 問題なし --");
  for (const p of plan.problems.slice(0, 50)) L.push(`  ${p}`);
  if (plan.problems.length > 50) L.push(`  …ほか ${plan.problems.length - 50} 件`);
  return L.join("\n");
}
