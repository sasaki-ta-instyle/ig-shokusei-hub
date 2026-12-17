/**
 * 個人インフラ（人ごとのツール）と職制インフラ（毎月）。
 * - 人ごとのツール：その人のアカウント（席）に付く。人件費（上乗せ・payroll）に入り、法定福利費は掛けない。グレード I は入れない
 * - 職制インフラ：チームで共有するもの。その職制の社外支出に毎月入る（今日の月までは使った、後は約束済み）。人件費・予算の元には入れない
 * - 権限：個人インフラは本人と管理者だけ（talent.editInfra）。職制インフラは社外支出を登録できる人（expense.create）
 */
import { describe, expect, it } from "vitest";
import { can, type Actor } from "@/lib/authz";
import { computeInfraEdit } from "@/lib/talent/access-rules";
import {
  computeShokuseiPl,
  infraMonthlyOn,
  makeWageLookup,
  monthlyActual,
  monthlyExtra,
  monthlyPayroll,
  NO_COMPANY,
  periodMonths,
  perHeadItemsOn,
  selectBudget,
  shokuseiToolExpenses,
  shokuseiToolMonthly,
  sumPl,
  type ExpenseIn,
  type ShokuseiPlInput,
  type WorkRule,
} from "@/lib/pl";

const RULES: WorkRule[] = [
  { effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" },
];
const DENOM = (238 * 7) / 12 + 11;
const PR = 2;
const BOSS = 9;
const months = periodMonths("2026-10-01", "2027-03-31");

describe("人ごとのツール（個人インフラ）", () => {
  const lookup = (tools: Map<number, { name: string; effectiveOn: string; monthlyAmount: number }[]>) =>
    makeWageLookup({
      rules: RULES,
      compensation: new Map([
        [1, [{ effectiveOn: "2026-04-01", monthlySalary: 300_000 }]],
        [BOSS, [{ effectiveOn: "2026-04-01", monthlySalary: 2_000_000 }]],
      ]),
      welfarePctOn: () => 15,
      grades: new Map([[BOSS, [{ effectiveOn: "2026-04-01", grade: "I" }]]]),
      perHead: [{ name: "Claude", effectiveOn: "2026-04-01", monthlyAmount: 4_000 }],
      tools,
    });
  const tools = new Map([
    [
      1,
      [
        { name: "ChatGPT", effectiveOn: "2026-11-01", monthlyAmount: 3_000 },
        { name: "ChatGPT", effectiveOn: "2027-01-01", monthlyAmount: 0 },
        { name: "ConoHa", effectiveOn: "2026-12-01", monthlyAmount: 1_500 },
      ],
    ],
    [BOSS, [{ name: "ChatGPT", effectiveOn: "2026-04-01", monthlyAmount: 3_000 }]],
  ]);

  it("適用日から効き、0 の行でやめる。上乗せには法定福利費を掛けない（1 人あたりの費用と同じ側）", () => {
    const w = lookup(tools);
    expect(w(1, "2026-10-26")?.extraHourly).toBeCloseTo(4_000 / DENOM, 8);
    expect(w(1, "2026-11-02")?.extraHourly).toBeCloseTo(7_000 / DENOM, 8);
    expect(w(1, "2026-12-07")?.extraHourly).toBeCloseTo(8_500 / DENOM, 8);
    expect(w(1, "2027-01-04")?.extraHourly).toBeCloseTo(5_500 / DENOM, 8);
    // 法定福利費が掛からないこと（家賃補助なら 1.15 倍になる額）
    expect(monthlyExtra(null, 3_000, 15)).toBe(3_000);
  });

  it("ツールが無ければ上乗せは今と同じ（1 円も変わらない）", () => {
    const a = lookup(new Map())(1, "2026-12-07")!;
    const b = makeWageLookup({ rules: RULES, compensation: new Map([[1, [{ effectiveOn: "2026-04-01", monthlySalary: 300_000 }]]]), welfarePctOn: () => 15, perHead: [{ name: "Claude", effectiveOn: "2026-04-01", monthlyAmount: 4_000 }] })(1, "2026-12-07")!;
    expect(a).toEqual(b);
  });

  it("グレード I の人はツールがあっても経費で持つ人（0 円）", () => {
    expect(lookup(tools)(BOSS, "2026-12-07")?.expensed).toBe(true);
  });

  it("payroll：月末時点のツールを unwelfared に足し、グレード I の人は足さない", () => {
    const r = monthlyPayroll({
      shokuseiId: PR,
      months,
      members: [
        { id: 1, primaryShokuseiId: PR, hireDate: null, archivedOn: null, compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 300_000 }], tools: tools.get(1) },
        { id: BOSS, primaryShokuseiId: PR, hireDate: null, archivedOn: null, compensation: [], tools: tools.get(BOSS), grades: [{ effectiveOn: "2026-04-01", grade: "I" }] },
      ],
    })!;
    expect(r.map((m) => m.unwelfared)).toEqual([0, 3_000, 4_500, 1_500, 1_500, 1_500]);
    expect(r.map((m) => m.allowance)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("人のページの今の月額：手当・共通のツール・個人のツールの合計。今の一覧はやめたものを除く", () => {
    const m = infraMonthlyOn(
      [{ effectiveOn: "2026-04-01", dcMonthly: 10_000, housingMonthly: 20_000, commuteMonthly: 5_000 }],
      [{ name: "Claude", effectiveOn: "2026-04-01", monthlyAmount: 4_000 }],
      tools.get(1)!,
      "2026-12-15",
    );
    expect(m).toEqual({ dc: 10_000, housing: 20_000, commute: 5_000, common: 4_000, personal: 4_500, total: 43_500 });
    expect(perHeadItemsOn(tools.get(1)!, "2027-01-15").map((t) => t.name)).toEqual(["ConoHa"]);
  });
});

describe("個人インフラの権限（talent.editInfra）", () => {
  const actor = (id: number, role: Actor["role"], subordinateIds: number[] = []): Actor => ({
    id,
    name: "x",
    role,
    baseRole: role === "admin" ? "chief" : role,
    isAdmin: role === "admin",
    primaryShokuseiId: PR,
    shokuseiIds: new Set([PR]),
    subordinateIds: new Set(subordinateIds),
  });
  it("本人と管理者は入れられる。上長・職制長・他のメンバーは他人の分を入れられない", () => {
    expect(can(actor(5, "member"), "talent.editInfra", { memberId: 5 })).toBe(true);
    expect(can(actor(1, "admin"), "talent.editInfra", { memberId: 5 })).toBe(true);
    expect(can(actor(6, "member"), "talent.editInfra", { memberId: 5 })).toBe(false);
    expect(can(actor(7, "lead", [5]), "talent.editInfra", { memberId: 5 })).toBe(false);
    expect(can(actor(8, "chief", [5]), "talent.editInfra", { memberId: 5 })).toBe(false);
    expect(can(null, "talent.editInfra", { memberId: 5 })).toBe(false);
  });
  it("AUTH_MODE=open では本人でも入れられない（本人確認が無いため）", () => {
    expect(computeInfraEdit(actor(5, "member"), 5, "open")).toBe(false);
    expect(computeInfraEdit(actor(5, "member"), 5, "google")).toBe(true);
    expect(computeInfraEdit(actor(1, "admin"), 5, "open")).toBe(false);
  });
  it("職制インフラは社外支出の登録と同じ（職制長・管理者。上長・メンバーは不可）", () => {
    expect(can(actor(8, "chief"), "expense.create", { shokuseiId: PR })).toBe(true);
    expect(can(actor(1, "admin"), "expense.create", { shokuseiId: PR })).toBe(true);
    expect(can(actor(7, "lead"), "expense.create", { shokuseiId: PR })).toBe(false);
    expect(can(actor(5, "member"), "expense.create", { shokuseiId: PR })).toBe(false);
  });
});

describe("職制インフラ（毎月）", () => {
  const tools = [
    { name: "Figma", effectiveOn: "2026-10-15", monthlyAmount: 6_000 },
    { name: "Figma", effectiveOn: "2027-02-01", monthlyAmount: 0 },
    { name: "サーバ", effectiveOn: "2026-12-31", monthlyAmount: 2_000 },
    { name: "サーバ", effectiveOn: "2027-01-01", monthlyAmount: 2_500 },
  ];

  it("その月の月末時点で効いている額。0 の行でやめる", () => {
    expect(shokuseiToolMonthly(tools, months)).toEqual([6_000, 6_000, 8_000, 8_500, 2_500, 2_500]);
  });

  it("今日を含む月までは使った（paid）、後の月は約束済み（committed）。会社なし・種類 tool・その月の 1 日", () => {
    const e = shokuseiToolExpenses({ shokuseiId: PR, months, tools, today: "2026-12-15" });
    expect(e.map((x) => [x.spentOn, x.status, x.amount])).toEqual([
      ["2026-10-01", "paid", 6_000],
      ["2026-11-01", "paid", 6_000],
      ["2026-12-01", "paid", 8_000],
      ["2027-01-01", "committed", 8_500],
      ["2027-02-01", "committed", 2_500],
      ["2027-03-01", "committed", 2_500],
    ]);
    expect(e.every((x) => x.companyId === null && x.kind === "tool" && x.recurringTool === true)).toBe(true);
    expect(shokuseiToolExpenses({ shokuseiId: PR, months, tools: [], today: "2026-12-15" })).toEqual([]);
    expect(() => shokuseiToolExpenses({ shokuseiId: PR, months, tools, today: "x" })).toThrow();
  });

  const base = (expenses: ExpenseIn[]): ShokuseiPlInput => ({
    shokuseiId: PR,
    wageOf: () => null,
    basis: { kind: "labor", salaryByMonth: Array(6).fill(3_000_000), welfarePct: 15, laborSharePct: 50 },
    companies: [{ id: 10, businessType: "cosme", salesBudget: 800_000_000 }],
    ratios: [],
    assignments: [{ companyId: 10, startMonth: 1, endMonth: 6 }],
    tasks: [],
    logs: [],
    expenses,
    today: "2026-12-15",
    asOfWeekStart: "2026-12-14",
    periodEnd: "2027-03-31",
  });
  const own: ExpenseIn = { shokuseiId: PR, companyId: 10, kind: "outsource", status: "paid", amount: 50_000, spentOn: "2026-11-20" };

  it("PL：社外支出（使った）と財布の約束済みに入り、会社別は会社なし。予算は変わらない", () => {
    const withTools = base([own, ...shokuseiToolExpenses({ shokuseiId: PR, months, tools, today: "2026-12-15" })]);
    const r = computeShokuseiPl(withTools);
    const r0 = computeShokuseiPl(base([own]));
    expect(r.actual.externalSpend - r0.actual.externalSpend).toBe(20_000);
    expect(r.wallet.committedBreakdown.external - r0.wallet.committedBreakdown.external).toBe(13_500);
    expect(r.recurringTool).toEqual({ paid: 20_000, committed: 13_500 });
    expect(r0.recurringTool).toEqual({ paid: 0, committed: 0 });
    expect(r.actual.budget).toBe(r0.actual.budget);
    expect(selectBudget(withTools).budget.total).toBe(selectBudget(base([own])).budget.total);
    expect(r.byCompany.find((c) => c.companyId === NO_COMPANY)?.externalSpend).toBe(20_000);
  });

  it("月別の合計は期の実績と一致し、ツールはその月に置かれる", () => {
    const input = base([own, ...shokuseiToolExpenses({ shokuseiId: PR, months, tools, today: "2026-12-15" })]);
    const r = computeShokuseiPl(input);
    const m = monthlyActual(input, r, months);
    expect(m.map((x) => x.externalSpend)).toEqual([6_000, 56_000, 8_000, 0, 0, 0]);
    expect(sumPl(m).externalSpend).toBe(r.actual.externalSpend);
  });

  it("職制インフラが無ければ PL の数字は 1 円も変わらない", () => {
    const a = computeShokuseiPl(base([own]));
    const b = computeShokuseiPl(base([own, ...shokuseiToolExpenses({ shokuseiId: PR, months, tools: [], today: "2026-12-15" })]));
    expect(b).toEqual(a);
  });
});
