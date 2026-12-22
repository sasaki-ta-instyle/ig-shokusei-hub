import { describe, expect, it } from "vitest";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";
import { HUB_TEMPLATES as SEED_HUB_TEMPLATES } from "@/db/onoff-seed-data";
import {
  DEFAULT_ON_JOIN_NAMES,
  HUB_TEMPLATES,
  MEBIUS_DIALPAD_SHOKUSEI,
  MEMBER_MODEL,
  NOT_IMPORTED_HR_TABLES,
  TABLES,
  TARGET_EMPTY_TABLES,
  checkSourceShape,
  checkTargetShape,
  connectionConfig,
  matchMembers,
  planDialpad,
  parseEnvValue,
  planImport,
  redact,
  renderReport,
  selectExpr,
} from "@/scripts/import-onoff-lib.mjs";

type Row = Record<string, unknown>;
type Hub = { id: number; name: string; email: string | null; archived: boolean };

const hub = (id: number, name: string, email: string | null, extra: Partial<Hub> = {}): Hub => ({ id, name, email, archived: false, ...extra });

const ENUMS: Record<string, string[]> = {
  hr_case_kind: ["JOIN", "LEAVE"],
  hr_anchor: ["NONE", "JOIN_DATE", "LAST_DAY", "LEAVE_DATE"],
  hr_service_action: ["CREATE", "DELETE"],
};

/** 職制ハブの職制（アーカイブしていない）。メビウスの 4 つ＋ほか 2 つ。 */
const SHOKUSEI = [
  { id: 1, name: "クリエイティブ" }, { id: 5, name: "プロダクト" }, { id: 6, name: "CRM・本店" }, { id: 7, name: "CS" }, { id: 13, name: "新規・モール" }, { id: 4, name: "労務・総務" },
];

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
    Service: [
      ...DEFAULT_ON_JOIN_NAMES.map((name: string, i: number) => rowOf("Service", { id: i + 1, name, teamId: 1, active: true })),
      rowOf("Service", { id: 10, name: "Dialpad（メビウス）", teamId: 1, active: true }),
      rowOf("Service", { id: 11, name: "Dialpad（INSTYLE / RSVP）", teamId: 1, active: true }),
      rowOf("Service", { id: 12, name: "Slack", teamId: 1, active: true }),
    ],
    AccountSet: [],
    TaskTemplate: [rowOf("TaskTemplate", { id: 1, kind: "JOIN", teamId: 1, anchor: "NONE", sortOrder: 30 })],
  };
}
const HUB = [hub(10, "職制 担当1", "ops@example.test"), hub(11, "職制 社員", "P@example.test"), hub(12, "職制 担当3", "old@example.test")];
const plan = (source = baseSource(), shokusei = SHOKUSEI) => planImport({ source, hubMembers: HUB, shokusei, enumValues: ENUMS });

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

describe("matchMembers", () => {
  it("matches members by lower-cased email", () => {
    const m = matchMembers(baseSource().Member, HUB);
    expect(m.get(1)?.hub?.id).toBe(10);
    expect(m.get(2)?.hub).toBeNull();
  });
});

describe("planImport（マスタだけ）", () => {
  it("maps members, drops unmatched team memberships and nulls other unmatched refs", () => {
    const p = plan();
    expect(p.problems).toEqual([]);
    expect(p.rows.hr_team_members).toEqual([{ member_id: 10, team_id: 1 }]);
    expect(p.rows.hr_teams[0].default_assignee_id).toBeNull();
    expect(p.unmatchedRefs.map((u: { column: string }) => u.column)).toEqual(["hr_team_members.member_id", "hr_teams.default_assignee_id"]);
  });
  it("moves only master tables (no people, accounts, assets, cases, logs or intake)", () => {
    const p = plan();
    expect(Object.keys(p.rows).sort()).toEqual(["hr_account_sets", "hr_services", "hr_task_templates", "hr_team_members", "hr_teams"]);
    expect(TABLES.map((t: { model: string }) => t.model)).not.toContain("Person");
    expect(p).not.toHaveProperty("people");
    expect(p).not.toHaveProperty("employment");
    expect(p).not.toHaveProperty("slackUpdates");
    expect(p).not.toHaveProperty("backoffice");
  });
  it("checks every moved table and the service links are empty, but not hr_people", () => {
    expect([...TARGET_EMPTY_TABLES].sort()).toEqual(
      ["hr_account_sets", "hr_service_infra", "hr_service_shokusei", "hr_services", "hr_task_templates", "hr_team_members", "hr_teams"].sort(),
    );
    expect(TARGET_EMPTY_TABLES).not.toContain("hr_people");
  });
  it("flags exactly SmartHR / Jinjer / Sansan / きぬ川 as 入社のときに最初から選ぶ (not Dialpad)", () => {
    const p = plan();
    expect(p.defaultOnJoin.map((s: { name: string }) => s.name)).toEqual(["SmartHR", "Jinjer", "Sansan", "きぬ川"]);
    const flags = Object.fromEntries(p.rows.hr_services.map((r: Row) => [r.name, r.default_on_join]));
    expect(flags["Dialpad（メビウス）"]).toBe(false);
    expect(flags["Dialpad（INSTYLE / RSVP）"]).toBe(false);
    expect(flags["Slack"]).toBe(false);
  });
  it("fails closed when a flagged service name is missing", () => {
    const s = baseSource();
    s.Service = s.Service.filter((r) => r.name !== "Sansan");
    expect(plan(s).problems.join("\n")).toMatch(/Sansan/);
  });
  it("adds the hub templates on the labor team after the last sort order", () => {
    const p = plan();
    expect(p.hubTemplates.map((t: { input_key: string; team_id: number; sort_order: number }) => [t.input_key, t.team_id, t.sort_order])).toEqual([
      ["hubMember", 1, 40], ["hubArchive", 1, 50],
    ]);
  });
  it("skips the hub templates when there is no labor team", () => {
    const s = baseSource();
    s.Team[0].key = "hr";
    const p = plan(s);
    expect(p.hubTemplates).toEqual([]);
    expect(p.hubTemplateNotes.join()).toContain("labor");
  });
  it("fails closed on unknown enum values, missing parents and missing members", () => {
    const s = baseSource();
    s.TaskTemplate[0].anchor = "SOMEDAY";
    s.TaskTemplate.push(rowOf("TaskTemplate", { id: 2, kind: "JOIN", teamId: 99, anchor: "NONE" }));
    s.MemberTeam.push(rowOf("MemberTeam", { memberId: 77, teamId: 1 }));
    s.AccountSet.push(rowOf("AccountSet", { id: 1, name: "標準", serviceIds: [1, 404], sortOrder: 0 }));
    const text = plan(s).problems.join("\n");
    expect(text).toMatch(/SOMEDAY/);
    expect(text).toMatch(/TaskTemplate.teamId = 99/);
    expect(text).toMatch(/MemberTeam.memberId = 77/);
    expect(text).toMatch(/AccountSet.serviceIds = 404/);
  });
  it("report lists services and both Dialpad mappings, never emails", () => {
    const text = renderReport({ sourceCounts: { Member: 3 }, plan: plan(), mode: "test", sourceTimeZone: "UTC" });
    expect(text).toContain("架空 担当2（MEMBER） → UNMATCHED");
    expect(text).toContain("Dialpad（メビウス）（職制を選ぶ）: プロダクト・CS・CRM・本店・新規・モール");
    expect(text).toContain("Dialpad（INSTYLE / RSVP）（職制を選ぶ）: クリエイティブ・労務・総務");
    expect(text).toContain("#12 Slack");
    expect(text).not.toMatch(/@/);
  });
});

describe("planDialpad（職制は名前で照合）", () => {
  const services = [
    { id: 10, name: "Dialpad（メビウス）" },
    { id: 11, name: "Dialpad（INSTYLE / RSVP）" },
    { id: 12, name: "Slack" },
  ];
  it("メビウスの 4 つの職制はメビウスに、それ以外のアーカイブしていない職制はすべて INSTYLE に", () => {
    const d = planDialpad(services, SHOKUSEI);
    expect(d.problems).toEqual([]);
    expect(d.mebius!.serviceId).toBe(10);
    expect(d.mebius!.shokusei.map((k: { name: string }) => k.name)).toEqual([...MEBIUS_DIALPAD_SHOKUSEI]);
    expect(d.instyle!.serviceId).toBe(11);
    expect(d.instyle!.shokusei.map((k: { id: number }) => k.id)).toEqual([1, 4]);
    const covered = d.rows.map((r: { shokusei_id: number }) => r.shokusei_id).sort((a: number, b: number) => a - b);
    expect(covered).toEqual(SHOKUSEI.map((k) => k.id).sort((a, b) => a - b));
    expect(new Set(covered).size).toBe(covered.length);
  });
  it("matches by name, not by production id", () => {
    const shifted = SHOKUSEI.map((k) => ({ ...k, id: k.id + 100 }));
    const d = planDialpad(services, shifted);
    expect(d.mebius!.shokusei.map((k: { id: number }) => k.id).sort()).toEqual([105, 106, 107, 113]);
  });
  it("aborts when one of the メビウス 職制 names is missing (does not fall through to INSTYLE)", () => {
    const d = planDialpad(services, SHOKUSEI.filter((k) => k.name !== "CS"));
    expect(d.problems.join()).toMatch(/職制「CS」/);
    expect(d.rows).toEqual([]);
    expect(plan(baseSource(), SHOKUSEI.filter((k) => k.name !== "新規・モール")).problems.join()).toMatch(/新規・モール/);
  });
  it("aborts unless there is exactly one メビウス Dialpad and one other Dialpad", () => {
    expect(planDialpad(services.filter((s) => s.id !== 11), SHOKUSEI).problems.join()).toMatch(/Dialpad/);
    expect(planDialpad([...services, { id: 13, name: "Dialpad（予備）" }], SHOKUSEI).problems.join()).toMatch(/Dialpad/);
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
    // 人のデータの表は ig-onoff にあっても読まない（列も見ない）
    expect(checkSourceShape({ ...ok, _prisma_migrations: [], Person: [{ column_name: "anything", data_type: "text", udt_name: "text" }], Account: [] })).toEqual([]);
    const bad: Record<string, Col[]> = { ...ok, Extra: [], Service: [...ok.Service, { column_name: "nickname", data_type: "text", udt_name: "text" }] };
    delete bad.AccountSet;
    bad.Service = bad.Service.map((c) => (c.column_name === "fields" ? { ...c, data_type: "text", udt_name: "text" } : c));
    const problems = checkSourceShape(bad).join("\n");
    expect(problems).toMatch(/Extra/);
    expect(problems).toMatch(/Service.nickname/);
    expect(problems).toMatch(/AccountSet/);
    expect(problems).toMatch(/Service.fields/);
  });
  it("matches the hr_* tables in db/schema.ts column for column", () => {
    const hrTables = (Object.values(schema) as unknown[])
      .filter((t): t is PgTable => typeof t === "object" && t !== null && Symbol.for("drizzle:IsDrizzleTable") in t)
      .filter((t) => getTableConfig(t).name.startsWith("hr_"));
    const targetCols = Object.fromEntries(hrTables.map((t) => {
      const c = getTableConfig(t);
      return [c.name, c.columns.map((col) => ({ column_name: col.name, data_type: "", udt_name: "" }))];
    }));
    // 職制ハブの hr_* は、移す表か、移さない表のどちらかに必ず入っている（新しい表を足したら決める）
    expect(Object.keys(targetCols).sort()).toEqual([...TABLES.map((s) => s.table), ...NOT_IMPORTED_HR_TABLES].sort());
    expect(checkTargetShape(targetCols)).toEqual([]);
  });
  it("hub templates are the same as db/onoff-seed-data.ts", () => {
    expect(HUB_TEMPLATES).toEqual(SEED_HUB_TEMPLATES);
  });
});
