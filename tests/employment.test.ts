/**
 * 雇用区分（社員・アルバイト・派遣・業務委託）。社員以外（アルバイト・派遣・業務委託）は、グレード I（社長）と同じく
 * 職制 PL で人件費に入れず、社員以外の人件費（社外支出の staff）で持つ。
 * - 判定はその週の月曜（時給）・月末（人件費の素）に効いている行。行が無ければ社員
 * - 入退社の雇用区分 → 職制ハブの雇用区分（lib/onoff/options.ts の employmentCategoryOf / hubEmploymentRow）
 */
import { describe, expect, it } from "vitest";
import {
  computeShokuseiPl,
  employmentOn,
  EXPENSED,
  expensedHours,
  isExpensed,
  isExpensedOn,
  laborCost,
  makeWageLookup,
  monthlyPayroll,
  periodMonths,
  type EmploymentChangeIn,
  type PayrollMemberIn,
  type ShokuseiPlInput,
  type WageSources,
  type WorkLogIn,
  type WorkRule,
} from "@/lib/pl";
import { employmentCategoryEnum } from "@/db/schema";
import { canSetEmployment, type Actor } from "@/lib/authz";
import { EMPLOYMENT_CATEGORIES, EMPLOYMENT_CATEGORY_LABEL } from "@/lib/master-labels";
import { EMPLOYMENTS, employmentCategoryOf, hubEmploymentRow } from "@/lib/onoff/options";
import { ValidationError } from "@/lib/validate";

const RULES: WorkRule[] = [
  { effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" },
];
const PERIOD = (w: string) => (w >= "2026-10-01" && w <= "2027-03-31" ? 15 : null);
const STAFF = 1;
const PART = 5;
const NON: EmploymentChangeIn[] = [{ effectiveOn: "2026-04-01", category: "part_time" }];

function sources(over: Partial<WageSources> = {}): WageSources {
  return {
    rules: RULES,
    compensation: new Map([
      [STAFF, [{ effectiveOn: "2026-04-01", monthlySalary: 300_000 }]],
      [PART, [{ effectiveOn: "2026-04-01", monthlySalary: 200_000 }]],
    ]),
    welfarePctOn: PERIOD,
    ...over,
  };
}
const log = (memberId: number, weekStart = "2026-12-07", hours = 8): WorkLogIn => ({ memberId, shokuseiId: 2, companyId: null, weekStart, hours, overtimeHours: 0 });

describe("employmentOn / isExpensedOn", () => {
  it("行が無ければ社員。その日に効いている最新の行の区分", () => {
    expect(employmentOn([], "2026-12-07")).toBe("employee");
    const rows: EmploymentChangeIn[] = [
      { effectiveOn: "2027-01-01", category: "employee" },
      { effectiveOn: "2026-10-01", category: "part_time" },
    ];
    expect(employmentOn(rows, "2026-09-30")).toBe("employee");
    expect(employmentOn(rows, "2026-10-01")).toBe("part_time");
    expect(employmentOn(rows, "2027-01-01")).toBe("employee");
  });

  it("グレード I か社員以外なら経費で持つ", () => {
    expect(isExpensedOn({ grades: [], employment: NON }, "2026-12-07")).toBe(true);
    expect(isExpensedOn({ grades: [{ effectiveOn: "2026-04-01", grade: "I" }], employment: [] }, "2026-12-07")).toBe(true);
    expect(isExpensedOn({ grades: [{ effectiveOn: "2026-04-01", grade: "N" }], employment: [{ effectiveOn: "2026-04-01", category: "employee" }] }, "2026-12-07")).toBe(false);
  });

  it("知らない区分の値は止める（社員として黙って通さない）", () => {
    expect(() => employmentOn([{ effectiveOn: "2026-04-01", category: "intern" as never }], "2026-12-07")).toThrow();
  });
});

describe("社員以外の人のログは人件費 0 円・時間は数える", () => {
  const lookup = makeWageLookup(sources({ employment: new Map([[PART, NON]]) }));

  it("報酬があっても EXPENSED。社員の人は今までどおりの時給", () => {
    expect(lookup(PART, "2026-12-07")).toBe(EXPENSED);
    expect(isExpensed(lookup(STAFF, "2026-12-07"))).toBe(false);
  });

  it("laborCost に入らず missingWage も立てない。expensedHours に出る", () => {
    const logs = [log(PART, "2026-12-07", 10), log(STAFF)];
    const r = laborCost(logs, 2, lookup);
    expect(r.missingWage).toBe(false);
    expect(r.cost).toBe(laborCost([log(STAFF)], 2, lookup).cost);
    expect(r.cost).toBeGreaterThan(0);
    expect(expensedHours(logs, 2, lookup)).toBe(10);
  });

  it("職制 PL：人件費が社員以外の分だけ減り、使った時間には入り、expensedHours に出る", () => {
    const input = (wageOf: ShokuseiPlInput["wageOf"]): ShokuseiPlInput => ({
      shokuseiId: 2,
      wageOf,
      basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
      companies: [],
      ratios: [],
      assignments: [],
      tasks: [],
      logs: [log(PART, "2026-12-07", 10), log(STAFF)],
      expenses: [],
      today: "2026-12-10",
      asOfWeekStart: "2026-12-07",
      periodEnd: "2027-03-31",
    });
    const before = computeShokuseiPl(input(makeWageLookup(sources())));
    const after = computeShokuseiPl(input(lookup));
    const partCost = laborCost([log(PART, "2026-12-07", 10)], 2, makeWageLookup(sources())).cost;
    expect(after.actual.laborCost).toBe(before.actual.laborCost - partCost);
    expect(after.laborHours).toBe(18);
    expect(after.expensedHours).toBe(10);
    expect(before.expensedHours).toBe(0);
    expect(after.missingWage).toBe(false);
  });
});

describe("切り替わる日（判定は週の月曜）", () => {
  it("社員 → 社員以外：切り替えの前の週は人件費、後の週は経費", () => {
    const lookup = makeWageLookup(sources({ employment: new Map([[PART, [{ effectiveOn: "2027-01-01", category: "part_time" }]]]) }));
    expect(isExpensed(lookup(PART, "2026-12-28"))).toBe(false);
    expect(isExpensed(lookup(PART, "2027-01-04"))).toBe(true);
    const logs = [log(PART, "2026-12-28", 8), log(PART, "2027-01-04", 6)];
    expect(expensedHours(logs, 2, lookup)).toBe(6);
    expect(laborCost(logs, 2, lookup).cost).toBe(laborCost([log(PART, "2026-12-28", 8)], 2, lookup).cost);
  });

  it("週の途中（水曜）からの切り替えは、その次の週から効く", () => {
    const lookup = makeWageLookup(sources({ employment: new Map([[PART, [{ effectiveOn: "2026-12-09", category: "part_time" }]]]) }));
    expect(isExpensed(lookup(PART, "2026-12-07"))).toBe(false);
    expect(isExpensed(lookup(PART, "2026-12-14"))).toBe(true);
  });

  it("社員以外 → 社員（逆）：前は経費、後は人件費", () => {
    const lookup = makeWageLookup(
      sources({
        employment: new Map([
          [
            PART,
            [
              { effectiveOn: "2026-04-01", category: "part_time" },
              { effectiveOn: "2027-01-01", category: "employee" },
            ],
          ],
        ]),
      }),
    );
    expect(isExpensed(lookup(PART, "2026-12-28"))).toBe(true);
    const after = lookup(PART, "2027-01-04");
    expect(after).not.toBeNull();
    expect(isExpensed(after)).toBe(false);
  });
});

describe("does not expense a member with no employment row", () => {
  it("雇用区分の行が無い人は社員のまま。省略・空の Map・ほかの人の行だけでも同じ時給", () => {
    const base = makeWageLookup(sources());
    const empty = makeWageLookup(sources({ employment: new Map() }));
    const other = makeWageLookup(sources({ employment: new Map([[99, NON]]) }));
    for (const week of ["2026-10-05", "2026-12-07", "2027-03-29"]) {
      expect(isExpensed(base(PART, week))).toBe(false);
      expect(empty(PART, week)).toEqual(base(PART, week));
      expect(other(PART, week)).toEqual(base(PART, week));
    }
  });

  it("人件費の素（payroll）も、行が無ければ省略と同じ", () => {
    const months = periodMonths("2026-10-01", "2027-03-31");
    const m: PayrollMemberIn = { id: PART, primaryShokuseiId: 2, hireDate: null, archivedOn: null, compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 200_000 }] };
    expect(monthlyPayroll({ shokuseiId: 2, months, members: [{ ...m, employment: [] }] })).toEqual(monthlyPayroll({ shokuseiId: 2, months, members: [m] }));
  });
});

describe("monthlyPayroll（予算の元）は月末に社員以外の人を数えない", () => {
  const months = periodMonths("2026-10-01", "2027-03-31");
  const member = (over: Partial<PayrollMemberIn>): PayrollMemberIn => ({ id: 1, primaryShokuseiId: 2, hireDate: null, archivedOn: null, compensation: [], ...over });
  const staff = member({ id: STAFF, compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 300_000 }] });
  const part = (employment: EmploymentChangeIn[]) =>
    member({
      id: PART,
      compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 200_000 }],
      allowances: [{ effectiveOn: "2026-04-01", dcMonthly: 1_000, housingMonthly: 2_000, commuteMonthly: 3_000 }],
      employment,
    });

  it("社員以外なら月収・手当・費用を数えない。社員以外の人しか報酬が無ければ null（未登録）", () => {
    expect(monthlyPayroll({ shokuseiId: 2, months, members: [part(NON)] })).toBeNull();
    const r = monthlyPayroll({ shokuseiId: 2, months, members: [staff, part(NON)] })!;
    expect(r.map((x) => x.salary)).toEqual(Array(6).fill(300_000));
    expect(r.map((x) => x.allowance)).toEqual(Array(6).fill(0));
    expect(r.map((x) => x.headcount)).toEqual(Array(6).fill(1));
  });

  it("月の途中で社員以外になったら、その月末から数えない（逆も）", () => {
    const toNon = monthlyPayroll({ shokuseiId: 2, months, members: [part([{ effectiveOn: "2026-12-15", category: "part_time" }])] })!;
    expect(toNon.map((x) => x.salary)).toEqual([200_000, 200_000, 0, 0, 0, 0]);
    const toEmp = monthlyPayroll({
      shokuseiId: 2,
      months,
      members: [
        part([
          { effectiveOn: "2026-04-01", category: "part_time" },
          { effectiveOn: "2027-02-01", category: "employee" },
        ]),
      ],
    })!;
    expect(toEmp.map((x) => x.salary)).toEqual([0, 0, 0, 0, 200_000, 200_000]);
    expect(toEmp.map((x) => x.allowance)).toEqual([0, 0, 0, 0, 5_000, 5_000]);
  });
});

describe("入退社の雇用区分 → 職制ハブの雇用区分", () => {
  it("EMPLOYMENTS のすべての値が決まる。アルバイト・派遣・業務委託は社員以外、それ以外は社員", () => {
    const got = Object.fromEntries(EMPLOYMENTS.map((e) => [e, employmentCategoryOf(e)]));
    expect(got).toEqual({
      正社員: "employee",
      契約社員: "employee",
      管理監督者: "employee",
      アルバイト週5日: "part_time",
      アルバイト週4日: "part_time",
      アルバイト週3日: "part_time",
      アルバイト週2日: "part_time",
      アルバイト週1日: "part_time",
      派遣: "dispatch",
      業務委託: "contractor",
    });
    for (const e of EMPLOYMENTS) {
      const expected = e === "派遣" ? "dispatch" : e === "業務委託" ? "contractor" : e.startsWith("アルバイト") ? "part_time" : "employee";
      expect(employmentCategoryOf(e), e).toBe(expected);
    }
  });

  it("選択肢に無い値（古い値・空・プロトタイプのキー）は決めずに止める", () => {
    for (const bad of ["代表取締役", "アルバイト", "", "constructor", "__proto__", "toString"]) {
      expect(() => employmentCategoryOf(bad), bad).toThrow(ValidationError);
    }
  });

  it("登録で入れる行：適用日は入社日（無ければ今日）、区分は雇用区分から", () => {
    expect(hubEmploymentRow({ employment: "アルバイト週3日", joinDate: new Date(Date.UTC(2027, 0, 5)) }, "2026-12-21")).toEqual({
      effectiveOn: "2027-01-05",
      category: "part_time",
      note: "入社の手続き（アルバイト週3日）",
    });
    expect(hubEmploymentRow({ employment: "正社員", joinDate: null }, "2026-12-21")).toEqual({
      effectiveOn: "2026-12-21",
      category: "employee",
      note: "入社の手続き（正社員）",
    });
    expect(() => hubEmploymentRow({ employment: "役員", joinDate: null }, "2026-12-21")).toThrow(ValidationError);
  });

  it("enum のすべての値に表示名がある", () => {
    expect([...EMPLOYMENT_CATEGORIES].sort()).toEqual([...employmentCategoryEnum.enumValues].sort());
    for (const c of employmentCategoryEnum.enumValues) expect(Object.hasOwn(EMPLOYMENT_CATEGORY_LABEL, c), c).toBe(true);
  });
});

describe("canSetEmployment（雇用区分を記録できる人）", () => {
  const actorOf = (role: Actor["role"], over: Partial<Actor> = {}): Actor => ({
    id: 10,
    name: "x",
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: 1,
    shokuseiIds: new Set([1]),
    subordinateIds: new Set(),
    ...over,
  });
  it("管理者と、労務・総務の印のある人", () => {
    expect(canSetEmployment(actorOf("admin"))).toBe(true);
    expect(canSetEmployment(actorOf("member", { isBackoffice: true }))).toBe(true);
  });
  it("does not let a plain member, a chief or a logged-out user set it", () => {
    expect(canSetEmployment(actorOf("member"))).toBe(false);
    expect(canSetEmployment(actorOf("chief", { isAdmin: true }))).toBe(false);
    expect(canSetEmployment(actorOf("member", { isOwner: true, isBackoffice: true }))).toBe(false);
    expect(canSetEmployment(null)).toBe(false);
  });
});

describe("雇用区分の 4 つと表示", () => {
  it("社員以外はアルバイト・派遣・業務委託（社員でないもの全部）", async () => {
    const { isNonEmployee } = await import("@/lib/pl/wage");
    const { EMPLOYMENT_CATEGORIES } = await import("@/lib/master-labels");
    for (const c of EMPLOYMENT_CATEGORIES) expect(isNonEmployee(c)).toBe(c !== "employee");
  });
  it("派遣・業務委託の期間も人件費ではなく経費で持つ", async () => {
    const { isExpensedOn } = await import("@/lib/pl/wage");
    for (const category of ["dispatch", "contractor", "part_time"] as const) {
      expect(isExpensedOn({ grades: [], employment: [{ effectiveOn: "2026-04-01", category }] }, "2026-05-01")).toBe(true);
    }
    expect(isExpensedOn({ grades: [], employment: [] }, "2026-05-01")).toBe(false);
  });
  it("一覧の表示は 代表 → 社長（グレード I）→ 雇用区分 の順", async () => {
    const { personKindLabel } = await import("@/lib/master-labels");
    expect(personKindLabel({ isOwner: true, isPresident: true, category: "employee" })).toBe("代表");
    expect(personKindLabel({ isOwner: false, isPresident: true, category: "part_time" })).toBe("社長");
    expect(personKindLabel({ isOwner: false, isPresident: false, category: "dispatch" })).toBe("派遣");
    expect(personKindLabel({ isOwner: false, isPresident: false, category: "contractor" })).toBe("業務委託");
    expect(personKindLabel({ isOwner: false, isPresident: false, category: "employee" })).toBe("社員");
  });
});

describe("グレードの段", () => {
  it("グレードから段（色）を引く。知らない値は null", async () => {
    const { gradeTier, GRADES } = await import("@/lib/talent/grades");
    expect(gradeTier("I")).toBe("I");
    expect(gradeTier("t'")).toBe("T");
    expect(gradeTier("E'")).toBe("E");
    expect(gradeTier("X")).toBeNull();
    expect(new Set(GRADES.map((g) => gradeTier(g.key)))).toEqual(new Set(["I", "N", "S", "T", "Y", "L", "E"]));
  });
});
