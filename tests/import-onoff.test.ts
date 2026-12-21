import { describe, expect, it } from "vitest";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";
import { HUB_TEMPLATES as SEED_HUB_TEMPLATES } from "@/db/onoff-seed-data";
import { EMPLOYMENT_CATEGORY as APP_EMPLOYMENT_CATEGORY, EMPLOYMENTS } from "@/lib/onoff/options";
import {
  EMPLOYMENT_CATEGORY,
  employmentCategoryOf,
  planEmployment,
  HUB_TEMPLATES,
  MEMBER_MODEL,
  TABLES,
  checkSourceShape,
  checkTargetShape,
  connectionConfig,
  linkPeople,
  matchMembers,
  parseEnvValue,
  planImport,
  redact,
  renderReport,
  selectExpr,
} from "@/scripts/import-onoff-lib.mjs";

type Row = Record<string, unknown>;
type Hub = { id: number; name: string; email: string | null; slack_user_id: string | null; is_backoffice: boolean; archived: boolean };

const hub = (id: number, name: string, email: string | null, extra: Partial<Hub> = {}): Hub => ({
  id, name, email, slack_user_id: null, is_backoffice: false, archived: false, ...extra,
});

const ENUMS: Record<string, string[]> = {
  hr_person_status: ["ACTIVE", "LEFT"],
  hr_account_status: ["ACTIVE", "STOPPED", "DELETED"],
  hr_case_kind: ["JOIN", "LEAVE"],
  hr_case_status: ["ACTIVE", "DONE", "CANCELED"],
  hr_anchor: ["NONE", "JOIN_DATE", "LAST_DAY", "LEAVE_DATE"],
  hr_service_action: ["CREATE", "DELETE"],
  hr_task_status: ["TODO", "DONE", "NA"],
  hr_intake_status: ["REQUESTED", "NEW", "IMPORTED", "DISMISSED"],
};

/** 列をすべて null で埋めた行に、渡した値を重ねる */
function rowOf(model: string, values: Row): Row {
  const spec = [...TABLES, MEMBER_MODEL].find((s) => s.model === model)!;
  return { ...Object.fromEntries(spec.cols.map((c) => [c.src, null])), ...values };
}

function baseSource(): Record<string, Row[]> {
  return {
    Member: [
      rowOf("Member", { id: 1, email: "Ops@Example.test", name: "架空 担当1", role: "ADMIN", slackUserId: "U1", active: true }),
      rowOf("Member", { id: 2, email: "gone@example.org", name: "架空 担当2", role: "MEMBER", slackUserId: "U2", active: true }),
      rowOf("Member", { id: 3, email: "old@example.test", name: "架空 担当3", role: "MEMBER", slackUserId: null, active: false }),
    ],
    Team: [rowOf("Team", { id: 1, key: "labor", name: "労務", sortOrder: 0, defaultAssigneeId: 2 })],
    MemberTeam: [rowOf("MemberTeam", { memberId: 1, teamId: 1 }), rowOf("MemberTeam", { memberId: 2, teamId: 1 })],
    Person: [rowOf("Person", { id: 1, name: "架空 社員", email: "p@example.test", emails: [], status: "ACTIVE" })],
    Service: [], Account: [], Asset: [], Case: [], AccountSet: [], AuditLog: [], IntakeLink: [], IntakeSubmission: [],
    TaskTemplate: [rowOf("TaskTemplate", { id: 1, kind: "JOIN", teamId: 1, anchor: "NONE", sortOrder: 30 })],
    CaseTask: [],
  };
}
const HUB = [hub(10, "職制 担当1", "ops@example.test"), hub(11, "職制 社員", "P@example.test"), hub(12, "職制 担当3", "old@example.test")];

describe("parseEnvValue", () => {
  it("reads plain, export, quoted and commented values", () => {
    expect(parseEnvValue("A=1\nDATABASE_URL=postgres://u@h/db\n", "DATABASE_URL")).toBe("postgres://u@h/db");
    expect(parseEnvValue('export DATABASE_URL="postgres://u:p@h/db?x=1"', "DATABASE_URL")).toBe("postgres://u:p@h/db?x=1");
    expect(parseEnvValue("DATABASE_URL='postgres://u@h/db' # note\r\n", "DATABASE_URL")).toBe("postgres://u@h/db");
    expect(parseEnvValue("DATABASE_URL=postgres://u@h/db # note", "DATABASE_URL")).toBe("postgres://u@h/db");
    expect(parseEnvValue("# DATABASE_URL=x\nDATABASE_URL=y\nDATABASE_URL=y", "DATABASE_URL")).toBe("y");
  });
  it("fails closed on missing, empty or conflicting values without echoing them", () => {
    expect(() => parseEnvValue("OTHER=1", "DATABASE_URL")).toThrow("ありません");
    expect(() => parseEnvValue("DATABASE_URL=", "DATABASE_URL")).toThrow("空");
    expect(() => parseEnvValue("DATABASE_URL=secret-a\nDATABASE_URL=secret-b", "DATABASE_URL")).toThrow(/^(?!.*secret).*2 回/);
    expect(() => parseEnvValue('DATABASE_URL="secret', "DATABASE_URL")).toThrow(/^(?!.*secret)/);
  });
});

describe("redact", () => {
  it("hides the url, its password and any other postgres url", () => {
    const url = "postgres://app:Pa55word!@127.0.0.1:5432/app";
    const out = redact(`failed ${url} / pass Pa55word! / other postgresql://x:y@z/w`, [url]);
    expect(out).not.toContain("Pa55word");
    expect(out).not.toContain("x:y@z");
    expect(out).toContain("<redacted-url>");
  });
});

describe("connectionConfig", () => {
  it("strips Prisma-only params and keeps the schema", () => {
    const c = connectionConfig("postgresql://u:p@db.example.test:5432/app?schema=onoff&connection_limit=5&sslmode=require");
    expect(c.schema).toBe("onoff");
    expect(c.connectionString).not.toContain("schema=");
    expect(c.connectionString).not.toContain("connection_limit");
    expect(c.ssl).toEqual({ rejectUnauthorized: false });
    expect(connectionConfig("postgres://u@127.0.0.1:5432/app").ssl).toBeUndefined();
    expect(connectionConfig("postgres://u@127.0.0.1:5432/app").schema).toBe("public");
    expect(() => connectionConfig("mysql://u@h/db")).toThrow();
  });
});

describe("selectExpr", () => {
  it("reads naive timestamps as UTC and tz timestamps through UTC", () => {
    expect(selectExpr("createdAt", "ts", "timestamp without time zone")).toBe(`to_char("createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.US') || 'Z' AS "createdAt"`);
    expect(selectExpr("created_at", "ts", "timestamp with time zone")).toContain(`AT TIME ZONE 'UTC'`);
    expect(selectExpr("data", "json", "jsonb")).toBe(`"data"::jsonb::text AS "data"`);
  });
});

describe("matchMembers / linkPeople", () => {
  it("matches members by lower-cased email", () => {
    const m = matchMembers(baseSource().Member, HUB);
    expect(m.get(1)?.hub?.id).toBe(10);
    expect(m.get(2)?.hub).toBeNull();
  });
  it("links a person only when exactly one member matches and no other person takes it", () => {
    const people = [
      { id: 1, name: "a", email: null, emails: ["X@Example.test", "private@mail.test"] },
      { id: 2, name: "b", email: "x2@example.test", emails: ["x3@example.test"] },
      { id: 3, name: "c", email: "y@example.test", emails: [] },
      { id: 4, name: "d", email: null, emails: ["Y@example.test"] },
      { id: 5, name: "e", email: null, emails: [] },
    ];
    const hubs = [hub(1, "X", "x@example.test"), hub(2, "X2", "x2@example.test"), hub(3, "X3", "x3@example.test"), hub(4, "Y", "y@example.test")];
    const { links, ambiguous } = linkPeople(people, hubs);
    expect([...links]).toEqual([[1, 1]]);
    expect(ambiguous.map((a: { personId: number; reason: string }) => [a.personId, a.reason])).toEqual([
      [2, "multiple-members"], [3, "shared-member"], [4, "shared-member"],
    ]);
  });
});

describe("planImport", () => {
  it("maps members, drops unmatched team memberships and nulls other unmatched refs", () => {
    const p = planImport({ source: baseSource(), hubMembers: HUB, enumValues: ENUMS });
    expect(p.problems).toEqual([]);
    expect(p.rows.hr_team_members).toEqual([{ member_id: 10, team_id: 1 }]);
    expect(p.rows.hr_teams[0].default_assignee_id).toBeNull();
    expect(p.rows.hr_people[0].member_id).toBe(11);
    expect(p.unmatchedRefs.map((u: { column: string }) => u.column)).toEqual(["hr_team_members.member_id", "hr_teams.default_assignee_id"]);
  });
  it("copies Slack ids only into empty hub slots", () => {
    const hubs = [hub(10, "職制 担当1", "ops@example.test", { slack_user_id: "UOTHER" }), ...HUB.slice(1)];
    const p = planImport({ source: baseSource(), hubMembers: hubs, enumValues: ENUMS });
    expect(p.slackUpdates).toEqual([]);
    expect(p.slackConflicts).toEqual(["職制 担当1"]);
    expect(planImport({ source: baseSource(), hubMembers: HUB, enumValues: ENUMS }).slackUpdates).toEqual([{ memberId: 10, name: "職制 担当1", slackUserId: "U1" }]);
  });
  it("grants backoffice only with the flag and only to active matched members", () => {
    expect(planImport({ source: baseSource(), hubMembers: HUB, enumValues: ENUMS }).backoffice).toEqual([]);
    const p = planImport({ source: baseSource(), hubMembers: HUB, enumValues: ENUMS, grantBackoffice: true });
    expect(p.backoffice).toEqual([{ memberId: 10, name: "職制 担当1" }]);
  });
  it("adds the hub templates on the labor team after the last sort order", () => {
    const p = planImport({ source: baseSource(), hubMembers: HUB, enumValues: ENUMS });
    expect(p.hubTemplates.map((t: { input_key: string; team_id: number; sort_order: number }) => [t.input_key, t.team_id, t.sort_order])).toEqual([
      ["hubMember", 1, 40], ["hubArchive", 1, 50],
    ]);
  });
  it("skips the hub templates when there is no labor team", () => {
    const s = baseSource();
    s.Team[0].key = "hr";
    const p = planImport({ source: s, hubMembers: HUB, enumValues: ENUMS });
    expect(p.hubTemplates).toEqual([]);
    expect(p.hubTemplateNotes.join()).toContain("labor");
  });
  it("fails closed on unknown enum values, missing parents and missing members", () => {
    const s = baseSource();
    s.Person[0].status = "RETIRED";
    s.TaskTemplate[0].teamId = 99;
    s.MemberTeam.push(rowOf("MemberTeam", { memberId: 77, teamId: 1 }));
    const p = planImport({ source: s, hubMembers: HUB, enumValues: ENUMS });
    expect(p.problems.join("\n")).toMatch(/RETIRED/);
    expect(p.problems.join("\n")).toMatch(/TaskTemplate.teamId = 99/);
    expect(p.problems.join("\n")).toMatch(/MemberTeam.memberId = 77/);
  });
  it("report names people and members but never prints emails", () => {
    const p = planImport({ source: baseSource(), hubMembers: HUB, enumValues: ENUMS });
    const text = renderReport({ sourceCounts: { Member: 3 }, plan: p, mode: "test", grantBackoffice: false, sourceTimeZone: "UTC" });
    expect(text).toContain("架空 担当2（MEMBER） → UNMATCHED");
    expect(text).not.toMatch(/@/);
  });
});

describe("table shapes", () => {
  it("flags missing, unknown and mistyped source columns", () => {
    const cols = (spec: { cols: { src: string; kind: string; enum?: (string | null)[] }[] }) =>
      spec.cols.map((c) => {
        const t: Record<string, [string, string]> = {
          int: ["integer", "int4"], member: ["integer", "int4"], text: ["text", "text"], bool: ["boolean", "bool"],
          ts: ["timestamp without time zone", "timestamp"], date: ["date", "date"], json: ["jsonb", "jsonb"],
          textarr: ["ARRAY", "_text"], intarr: ["ARRAY", "_int4"], enum: ["USER-DEFINED", String(c.enum?.[0])],
        };
        return { column_name: c.src, data_type: t[c.kind][0], udt_name: t[c.kind][1] };
      });
    type Col = { column_name: string; data_type: string; udt_name: string };
    const ok: Record<string, Col[]> = Object.fromEntries([...TABLES, MEMBER_MODEL].map((s) => [s.model, cols(s)]));
    expect(checkSourceShape({ ...ok, _prisma_migrations: [] })).toEqual([]);
    const bad: Record<string, Col[]> = { ...ok, Extra: [], Person: [...ok.Person, { column_name: "nickname", data_type: "text", udt_name: "text" }] };
    delete bad.AuditLog;
    bad.Asset = bad.Asset.map((c) => (c.column_name === "attrs" ? { ...c, data_type: "text", udt_name: "text" } : c));
    const problems = checkSourceShape(bad).join("\n");
    expect(problems).toMatch(/Extra/);
    expect(problems).toMatch(/Person.nickname/);
    expect(problems).toMatch(/AuditLog/);
    expect(problems).toMatch(/Asset.attrs/);
  });
  it("matches the hr_* tables in db/schema.ts column for column", () => {
    const hrTables = (Object.values(schema) as unknown[])
      .filter((t): t is PgTable => typeof t === "object" && t !== null && Symbol.for("drizzle:IsDrizzleTable") in t)
      .filter((t) => getTableConfig(t).name.startsWith("hr_"));
    const targetCols = Object.fromEntries(hrTables.map((t) => {
      const c = getTableConfig(t);
      return [c.name, c.columns.map((col) => ({ column_name: col.name, data_type: "", udt_name: "" }))];
    }));
    expect(Object.keys(targetCols).sort()).toEqual(TABLES.map((s) => s.table).sort());
    expect(checkTargetShape(targetCols)).toEqual([]);
  });
  it("hub templates are the same as db/onoff-seed-data.ts", () => {
    expect(HUB_TEMPLATES).toEqual(SEED_HUB_TEMPLATES);
  });
});

describe("職制ハブの雇用区分（ig-onoff の Person.employment）", () => {
  it("対応表は lib/onoff/options.ts と同じ（EMPLOYMENTS のすべての値）", () => {
    expect(EMPLOYMENT_CATEGORY).toEqual(APP_EMPLOYMENT_CATEGORY);
    expect(Object.keys(EMPLOYMENT_CATEGORY).sort()).toEqual([...EMPLOYMENTS].sort());
  });
  it("表に無い値・空・プロトタイプのキーは null（取り込みは止めない）", () => {
    for (const bad of ["役員", "", null, undefined, "__proto__", "constructor"]) expect(employmentCategoryOf(bad)).toBeNull();
    expect(employmentCategoryOf("アルバイト週2日")).toBe("non_employee");
    expect(employmentCategoryOf("正社員")).toBe("employee");
  });

  const hubs = [
    { ...hub(1, "管理 一", "admin@example.test"), is_admin: true, has_employment: false },
    { ...hub(10, "職制 アルバイト", "a@example.test"), is_admin: false, has_employment: false },
    { ...hub(11, "職制 正社員", "b@example.test"), is_admin: false, has_employment: false },
    { ...hub(12, "職制 記録済み", "c@example.test"), is_admin: false, has_employment: true },
    { ...hub(13, "職制 古い区分", "d@example.test"), is_admin: false, has_employment: false },
    { ...hub(14, "職制 派遣", "e@example.test"), is_admin: false, has_employment: false },
  ];
  const people: { id: number; name: string; employment: string; joinDate: string | null }[] = [
    { id: 1, name: "架空 アルバイト", employment: "アルバイト週3日", joinDate: "2026-04-01" },
    { id: 2, name: "架空 正社員", employment: "正社員", joinDate: "2026-04-01" },
    { id: 3, name: "架空 記録済み", employment: "業務委託", joinDate: "2026-05-01" },
    { id: 4, name: "架空 古い区分", employment: "役員", joinDate: null },
    { id: 5, name: "架空 派遣", employment: "派遣", joinDate: null },
    { id: 6, name: "架空 ひも付かない", employment: "派遣", joinDate: null },
  ];
  const links = new Map([[1, 10], [2, 11], [3, 12], [4, 13], [5, 14]]);

  it("社員以外だけ入れる。入社日が無ければ取り込み日。行がある人・決められない値は入れずに報告へ", () => {
    const e = planEmployment({ people, links, hubMembers: hubs, today: "2026-12-21" });
    expect(e.problems).toEqual([]);
    expect(e.inserts).toEqual([
      { memberId: 10, name: "架空 アルバイト", category: "non_employee", effectiveOn: "2026-04-01", note: "ig-onoff から移行（アルバイト週3日）" },
      { memberId: 14, name: "架空 派遣", category: "non_employee", effectiveOn: "2026-12-21", note: "ig-onoff から移行（派遣）" },
    ]);
    expect(e.skippedExisting).toEqual(["架空 記録済み"]);
    expect(e.undecidable).toEqual(["架空 古い区分"]);
    expect(e.recorder).toEqual({ id: 1, name: "管理 一" });
  });

  it("does not insert anything for employees or unlinked people", () => {
    const e = planEmployment({ people: [people[1], people[5]], links, hubMembers: hubs, today: "2026-12-21" });
    expect(e.inserts).toEqual([]);
    expect(e.undecidable).toEqual([]);
  });

  it("入れる行があるのに管理者がいない・取り込み日が無いなら問題にする（黙って入れない）", () => {
    const noAdmin = hubs.map((h) => ({ ...h, is_admin: false }));
    expect(planEmployment({ people, links, hubMembers: noAdmin, today: "2026-12-21" }).problems.join()).toMatch(/管理者/);
    expect(planEmployment({ people, links, hubMembers: hubs, today: null }).problems.join()).toMatch(/適用日/);
  });

  it("planImport が組み込み、報告に名前・区分・日付を出す", () => {
    const source = baseSource();
    source.Person = [
      rowOf("Person", { id: 1, name: "架空 社員", email: "p@example.test", emails: [], status: "ACTIVE", employment: "アルバイト週1日", joinDate: "2026-11-02" }),
    ];
    const hubMembers = HUB.map((h) => ({ ...h, is_admin: h.id === 10, has_employment: false }));
    const p = planImport({ source, hubMembers, enumValues: ENUMS, today: "2026-12-21" });
    expect(p.problems).toEqual([]);
    expect(p.employment.inserts).toEqual([
      { memberId: 11, name: "架空 社員", category: "non_employee", effectiveOn: "2026-11-02", note: "ig-onoff から移行（アルバイト週1日）" },
    ]);
    const text = renderReport({ sourceCounts: { Member: 3 }, plan: p, mode: "test", grantBackoffice: false, sourceTimeZone: "UTC" });
    expect(text).toContain("架空 社員 → 社員以外（2026-11-02 から）");
    expect(text).toContain("記録者 職制 担当1");
  });
});

