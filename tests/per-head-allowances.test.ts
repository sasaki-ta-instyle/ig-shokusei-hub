/**
 * 1 人あたりの費用・手当（確定拠出・家賃補助・交通費）と、グレード I（社長）を経費で持つ扱い。
 * - 時間あたりの上乗せ = {（家賃補助 ＋ 交通費）×（1 ＋ 法定福利費率）＋ 確定拠出 ＋ 1 人あたりの費用}÷（月の所定時間 ＋ 固定残業）
 * - グレード I の人のログは時間に入れ、0 円・時給なしにしない
 * - payroll（予算の元）に手当・1 人あたりの費用が入り、グレード I は入らない
 */
import { describe, expect, it } from "vitest";
import {
  actualsByMember,
  buildLedger,
  computeShokuseiPl,
  decideCompanyRatios,
  EXPENSED,
  expensedHours,
  extraHourlyOn,
  isExpensed,
  laborBreakdown,
  laborBudget,
  laborCost,
  logCost,
  makeWageLookup,
  monthlyExtra,
  monthlyPayroll,
  monthlyScheduledHours,
  periodMonths,
  perHeadTotalOn,
  personalMonthly,
  selectBudget,
  shokuseiBudget,
  type Allowance,
  type PayrollMemberIn,
  type ShokuseiPlInput,
  type WageSources,
  type WorkLogIn,
  type WorkRule,
} from "@/lib/pl";
import { expenseKindEnum } from "@/db/schema";
import { EXPENSE_KIND_LABEL, EXPENSE_KINDS } from "@/app/pl/_lib/labels";
import { MEMBER_CSV_HEADER, parseMemberCsv, type MemberCsvContext } from "@/lib/members/csv-import";

const RULES: WorkRule[] = [
  { effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" },
];
/** 2026 年度の月の所定時間 = 238 日 × 7 時間 ÷ 12。 */
const SCHEDULED = (238 * 7) / 12;
const SALARY = 300_000;
const HOURLY = SALARY / (SCHEDULED + 11 * 1.25);
const PERIOD = (w: string) => (w >= "2026-10-01" && w <= "2027-03-31" ? 15 : null);
const BOSS = 9;

function sources(over: Partial<WageSources> = {}): WageSources {
  return {
    rules: RULES,
    compensation: new Map([
      [1, [{ effectiveOn: "2026-04-01", monthlySalary: SALARY }]],
      [BOSS, [{ effectiveOn: "2026-04-01", monthlySalary: 2_000_000 }]],
    ]),
    welfarePctOn: PERIOD,
    grades: new Map([[BOSS, [{ effectiveOn: "2026-04-01", grade: "I" }]]]),
    ...over,
  };
}

describe("時間あたりの上乗せ（手当・1 人あたりの費用）", () => {
  it("法定福利費は家賃補助・交通費にだけ掛け、確定拠出と 1 人あたりの費用には掛けない", () => {
    const a: Allowance = { effectiveOn: "2026-04-01", dcMonthly: 10_000, housingMonthly: 20_000, commuteMonthly: 10_000 };
    expect(monthlyExtra(a, 5_000, 15)).toBeCloseTo(30_000 * 1.15 + 10_000 + 5_000, 8);
    expect(monthlyExtra(null, 0, 15)).toBe(0);
  });

  it("÷（月の所定時間 ＋ 固定残業）。割増は掛けない", () => {
    expect(monthlyScheduledHours(RULES[0], 2026)).toBeCloseTo(SCHEDULED, 8);
    expect(extraHourlyOn(14_983, RULES, "2026-12-07")).toBeCloseTo(14_983 / (SCHEDULED + 11), 8);
  });

  it("logCost：給与分は今の式、上乗せは残業時間にも割増なしで掛け、円は最後に 1 回だけ丸める", () => {
    const w = { hourly: 2000, overtimePremium: 1.25, welfarePct: 15, extraHourly: 100.4 };
    // 給与分 {(8−2)×2000 ＋ 2×2000×1.25}×1.15 = 19,550 ／ 上乗せ 8 × 100.4 = 803.2 → 20,353.2 → 20,353
    expect(logCost(8, 2, w)).toBe(Math.round(19_550 + 803.2));
    // 上乗せが無ければ今と同じ数字
    expect(logCost(8, 2, { ...w, extraHourly: 0 })).toBe(19_550);
    expect(logCost(8, 2, { hourly: 2000, overtimePremium: 1.25, welfarePct: 15 })).toBe(19_550);
  });

  it("makeWageLookup：その週に効いている手当と、名前ごとに最新の 1 人あたりの費用を使う（適用日で切り替わる）", () => {
    const lookup = makeWageLookup(
      sources({
        allowances: new Map([
          [
            1,
            [
              { effectiveOn: "2026-10-01", dcMonthly: 0, housingMonthly: 20_000, commuteMonthly: 10_000 },
              { effectiveOn: "2027-01-01", dcMonthly: 5_000, housingMonthly: 0, commuteMonthly: 10_000 },
            ],
          ],
        ]),
        perHead: [
          { name: "Google Workspace", effectiveOn: "2026-04-01", monthlyAmount: 1_600 },
          { name: "Slack", effectiveOn: "2026-04-01", monthlyAmount: 1_000 },
          { name: "Slack", effectiveOn: "2027-02-01", monthlyAmount: 0 },
          { name: "Claude", effectiveOn: "2026-12-01", monthlyAmount: 4_000 },
        ],
      }),
    );
    const denom = SCHEDULED + 11;
    expect(lookup(1, "2026-11-02")?.extraHourly).toBeCloseTo((30_000 * 1.15 + 2_600) / denom, 8);
    expect(lookup(1, "2026-12-07")?.extraHourly).toBeCloseTo((30_000 * 1.15 + 6_600) / denom, 8);
    expect(lookup(1, "2027-01-04")?.extraHourly).toBeCloseTo((10_000 * 1.15 + 5_000 + 6_600) / denom, 8);
    expect(lookup(1, "2027-02-01")?.extraHourly).toBeCloseTo((10_000 * 1.15 + 5_000 + 5_600) / denom, 8);
    // 給与分の時給は変わらない
    expect(lookup(1, "2027-02-01")?.hourly).toBeCloseTo(HOURLY, 8);
  });

  it("手当も 1 人あたりの費用も無ければ、上乗せ 0 で今と同じ時給", () => {
    const w = makeWageLookup(sources())(1, "2026-12-07")!;
    expect(w.extraHourly).toBe(0);
    expect(w.hourly).toBeCloseTo(HOURLY, 8);
    expect(logCost(8, 1, w)).toBe(Math.round((7 * HOURLY + 1 * HOURLY * 1.25) * 1.15));
  });

  it("perHeadTotalOn：まだ始まっていない費用は数えない、0 の行でやめる", () => {
    const costs = [
      { name: "A", effectiveOn: "2026-04-01", monthlyAmount: 1000 },
      { name: "A", effectiveOn: "2026-12-01", monthlyAmount: 0 },
      { name: "B", effectiveOn: "2027-01-01", monthlyAmount: 500 },
    ];
    expect(perHeadTotalOn(costs, "2026-11-30")).toBe(1000);
    expect(perHeadTotalOn(costs, "2026-12-01")).toBe(0);
    expect(perHeadTotalOn(costs, "2027-01-01")).toBe(500);
    expect(() => perHeadTotalOn([{ name: "X", effectiveOn: "2026-01-01", monthlyAmount: -1 }], "2026-02-01")).toThrow();
  });
});

describe("グレード I（社長）は人件費ではなく経費で持つ", () => {
  const lookup = makeWageLookup(sources({ perHead: [{ name: "Claude", effectiveOn: "2026-04-01", monthlyAmount: 4_000 }] }));
  const log = (memberId: number, hours = 8): WorkLogIn => ({ memberId, shokuseiId: 2, companyId: null, weekStart: "2026-12-07", hours, overtimeHours: 0 });

  it("その週にグレード I なら EXPENSED（報酬があっても時給にしない）。I になる前は通常の時給", () => {
    expect(isExpensed(lookup(BOSS, "2026-12-07"))).toBe(true);
    expect(lookup(BOSS, "2026-12-07")).toBe(EXPENSED);
    const later = makeWageLookup(sources({ grades: new Map([[BOSS, [{ effectiveOn: "2026-04-01", grade: "N" }, { effectiveOn: "2027-01-01", grade: "I" }]]]) }));
    expect(isExpensed(later(BOSS, "2026-12-28"))).toBe(false);
    expect(isExpensed(later(BOSS, "2027-01-04"))).toBe(true);
  });

  it("人件費：I の人のログは 0 円、missingWage にしない。時間は数え、expensedHours に出す", () => {
    const logs = [log(BOSS, 10), log(1, 8)];
    const r = laborCost(logs, 2, lookup);
    expect(r.missingWage).toBe(false);
    expect(r.cost).toBe(laborCost([log(1, 8)], 2, lookup).cost);
    expect(expensedHours(logs, 2, lookup)).toBe(10);
  });

  it("報酬の無い人（I でない）は今までどおり時給なし", () => {
    expect(laborCost([log(3)], 2, lookup)).toEqual({ cost: 0, missingWage: true });
  });

  it("プロジェクト・台帳・ホームの月別も 0 円・時給なしにしない・時間は数える", () => {
    const t = { taskId: 1, memberId: BOSS, shokuseiId: 2, weekStart: "2026-12-07", hours: 6, overtimeHours: 1, approved: true };
    expect(actualsByMember([t], lookup).get(BOSS)!.approved).toEqual({ hours: 6, overtimeHours: 1, cost: 0, missingWage: false });
    const ledger = buildLedger({
      logs: [{ ...t, companyId: null, projectId: null, taskId: null }],
      tasks: [],
      projects: [],
      companies: [],
      shokusei: [{ id: 2, name: "PR" }],
      wageOf: lookup,
    });
    expect(ledger.total).toMatchObject({ hours: 6, overtimeHours: 1, cost: 0, missingWage: false });
    const pm = personalMonthly(periodMonths("2026-10-01", "2027-03-31"), [t], [], lookup);
    expect(pm.total.approved).toEqual({ hours: 6, overtimeHours: 1, cost: 0, missingWage: false });
  });

  it("職制 PL：人件費に入らず、時給なしの警告も立てず、経費で持つ人の時間を返す", () => {
    const i: ShokuseiPlInput = {
      shokuseiId: 2,
      wageOf: lookup,
      basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
      companies: [],
      ratios: [],
      assignments: [],
      tasks: [],
      logs: [log(BOSS, 10)],
      expenses: [],
      today: "2026-12-10",
      asOfWeekStart: "2026-12-07",
      periodEnd: "2027-03-31",
    };
    const r = computeShokuseiPl(i);
    expect(r.actual.laborCost).toBe(0);
    expect(r.missingWage).toBe(false);
    expect(r.laborHours).toBe(10);
    expect(r.expensedHours).toBe(10);
  });
});

describe("monthlyPayroll（予算の元）に手当・1 人あたりの費用を入れ、グレード I は入れない", () => {
  const months = periodMonths("2026-10-01", "2027-03-31");
  const member = (over: Partial<PayrollMemberIn>): PayrollMemberIn => ({ id: 1, primaryShokuseiId: 2, hireDate: null, archivedOn: null, compensation: [], ...over });
  const perHead = [{ name: "Claude", effectiveOn: "2027-01-01", monthlyAmount: 4_000 }];

  it("月末時点の手当・費用を足す。月収の無い人（I 以外）も手当・費用は足す", () => {
    const r = monthlyPayroll({
      shokuseiId: 2,
      months,
      perHead,
      members: [
        member({
          id: 1,
          compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 300_000 }],
          allowances: [{ effectiveOn: "2026-12-15", dcMonthly: 10_000, housingMonthly: 20_000, commuteMonthly: 5_000 }],
        }),
        member({ id: 2 }),
      ],
    })!;
    expect(r.map((m) => m.salary)).toEqual([300_000, 300_000, 300_000, 300_000, 300_000, 300_000]);
    expect(r.map((m) => m.allowance)).toEqual([0, 0, 25_000, 25_000, 25_000, 25_000]);
    expect(r.map((m) => m.unwelfared)).toEqual([0, 0, 10_000, 10_000 + 8_000, 10_000 + 8_000, 10_000 + 8_000]);
    expect(r.map((m) => m.headcount)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it("月末にグレード I の人は月収も手当も費用も数えない。I の人しか報酬が無ければ null（未登録）", () => {
    const boss = member({
      id: 9,
      compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 2_000_000 }],
      allowances: [{ effectiveOn: "2026-04-01", dcMonthly: 1, housingMonthly: 1, commuteMonthly: 1 }],
      grades: [{ effectiveOn: "2026-04-01", grade: "I" }],
    });
    expect(monthlyPayroll({ shokuseiId: 2, months, perHead, members: [boss] })).toBeNull();
    const r = monthlyPayroll({ shokuseiId: 2, months, perHead, members: [boss, member({ id: 1, compensation: [{ effectiveOn: "2026-04-01", monthlySalary: 300_000 }] })] })!;
    expect(r.map((m) => m.salary)).toEqual(Array(6).fill(300_000));
    expect(r.map((m) => m.unwelfared)).toEqual([0, 0, 0, 4_000, 4_000, 4_000]);
  });
});

describe("laborBudget：法定福利費は給与・家賃補助・交通費に 1 回だけ掛ける", () => {
  const MAN = 10_000;
  const ratio = shokuseiBudget({ companies: [], ratios: [], assignments: [] });

  it("人件費（込み）= 給与 ＋ 家賃補助・交通費 ＋ 法定福利費 ＋ 確定拠出・1 人あたりの費用", () => {
    const b = laborBudget({
      basis: {
        kind: "labor",
        salaryByMonth: Array(6).fill(300 * MAN),
        allowanceByMonth: Array(6).fill(20 * MAN),
        unwelfaredByMonth: Array(6).fill(5 * MAN),
        welfarePct: 15,
        laborSharePct: 50,
      },
      ratioBudget: ratio,
      logs: [],
      shokuseiId: 2,
    })!;
    expect(b.byMonth[0]).toEqual({ salary: 300 * MAN, allowance: 20 * MAN, welfare: 48 * MAN, unwelfared: 5 * MAN, laborWithWelfare: 373 * MAN });
    expect(b.welfare).toBe(288 * MAN);
    expect(b.laborWithWelfare).toBe(2_238 * MAN);
    expect(b.total).toBe(4_476 * MAN);
    expect(laborBreakdown(b)).toEqual({ salary: 1_800 * MAN, allowance: 120 * MAN, welfare: 288 * MAN, unwelfared: 30 * MAN });
  });

  it("手当も費用も 0 なら今と同じ数字（省略したときとも一致）", () => {
    const base = { kind: "labor" as const, salaryByMonth: Array(6).fill(320 * MAN), welfarePct: 15, laborSharePct: 50 };
    const a = laborBudget({ basis: base, ratioBudget: ratio, logs: [], shokuseiId: 2 })!;
    const z = laborBudget({ basis: { ...base, allowanceByMonth: Array(6).fill(0), unwelfaredByMonth: Array(6).fill(0) }, ratioBudget: ratio, logs: [], shokuseiId: 2 })!;
    expect(z.total).toBe(a.total);
    expect(z.laborWithWelfare).toBe(2_208 * MAN);
  });

  it("月数の違う配列・負の値は止める", () => {
    const base = { kind: "labor" as const, salaryByMonth: Array(6).fill(1), welfarePct: 15, laborSharePct: 50 };
    expect(() => laborBudget({ basis: { ...base, allowanceByMonth: [1] }, ratioBudget: ratio, logs: [], shokuseiId: 2 })).toThrow();
    expect(() => laborBudget({ basis: { ...base, unwelfaredByMonth: Array(6).fill(-1) }, ratioBudget: ratio, logs: [], shokuseiId: 2 })).toThrow();
  });

  it("比率を決めた後の予算は、手当・費用を足しても変わらない（比率で固定）。決める元には入る", () => {
    const MEBIUS = 10;
    const i = (allowance: number): ShokuseiPlInput => ({
      shokuseiId: 2,
      wageOf: () => null,
      basis: { kind: "labor", salaryByMonth: Array(6).fill(320 * MAN), allowanceByMonth: Array(6).fill(allowance), welfarePct: 15, laborSharePct: 50 },
      companies: [{ id: MEBIUS, businessType: "cosme", salesBudget: 80_000 * MAN }],
      ratios: [],
      assignments: [{ companyId: MEBIUS, startMonth: 1, endMonth: 6 }],
      tasks: [],
      logs: [],
      expenses: [],
      today: "2026-10-01",
      asOfWeekStart: "2026-09-28",
      periodEnd: "2027-03-31",
    });
    const labor0 = laborBudget({ basis: i(0).basis, ratioBudget: shokuseiBudget(i(0)), logs: [], shokuseiId: 2 })!;
    const ratios = decideCompanyRatios({ labor: labor0, salesBudgetByCompany: new Map([[MEBIUS, 80_000 * MAN]]) });
    const saved = { decidedAt: "2026-10-01T00:00:00.000Z", decidedBy: 1, rows: ratios };
    const before = selectBudget({ ...i(0), companyRatios: saved }).budget.total;
    const after = selectBudget({ ...i(10 * MAN), companyRatios: saved }).budget.total;
    expect(after).toBe(before);
    // 決める元（今の人件費から）は手当の分だけ増える
    const labor1 = laborBudget({ basis: i(10 * MAN).basis, ratioBudget: shokuseiBudget(i(10 * MAN)), logs: [], shokuseiId: 2 })!;
    expect(labor1.laborWithWelfare - labor0.laborWithWelfare).toBe(6 * 10 * MAN * 1.15);
  });
});

describe("経費の種類「派遣・業務委託・アルバイト・社長」（staff）", () => {
  it("enum のすべての値が選択肢と表示名に行き渡っている", () => {
    for (const k of expenseKindEnum.enumValues) {
      expect(EXPENSE_KINDS).toContain(k);
      expect(Object.hasOwn(EXPENSE_KIND_LABEL, k), k).toBe(true);
    }
    expect(EXPENSE_KIND_LABEL.staff).toBe("派遣・業務委託・アルバイト・社長");
  });
});

describe("メンバー CSV の手当の列", () => {
  const ctx: MemberCsvContext = {
    members: [{ id: 1, name: "山田", email: "yamada@instyle.group", archived: false, role: "member", isAdmin: false, primaryShokuseiId: 2, leadMemberId: null, extraShokuseiIds: [] }],
    shokusei: [{ id: 2, code: "pr", name: "PR", archived: false }],
    allowances: new Map([[1, [{ effectiveOn: "2026-04-01", dcMonthly: 10_000, housingMonthly: 20_000, commuteMonthly: 5_000 }]]]),
  };
  const H = MEMBER_CSV_HEADER.join(",");
  const row = (cells: Partial<Record<(typeof MEMBER_CSV_HEADER)[number], string>>) => MEMBER_CSV_HEADER.map((h) => cells[h] ?? "").join(",");

  it("見出しの最後に dc_monthly,housing_monthly,commute_monthly,allowance_effective_on", () => {
    expect(MEMBER_CSV_HEADER.slice(-4)).toEqual(["dc_monthly", "housing_monthly", "commute_monthly", "allowance_effective_on"]);
  });

  it("入れたセルだけ変え、空のセルはその日に効いている今の額のまま", () => {
    const r = parseMemberCsv([H, row({ email: "yamada@instyle.group", housing_monthly: "30000", allowance_effective_on: "2026-12-01" })].join("\n"), ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plans[0].allowance).toEqual({ effectiveOn: "2026-12-01", dcMonthly: 10_000, housingMonthly: 30_000, commuteMonthly: 5_000 });
    expect(r.plans[0].changes).toEqual(["手当"]);
  });

  it("手当の列がすべて空なら触らない", () => {
    const r = parseMemberCsv([H, row({ email: "yamada@instyle.group" })].join("\n"), ctx);
    expect(r.ok && r.plans[0].allowance).toBeNull();
  });

  it("手当を入れたら適用日は必須・適用日だけは不可・負や文字は誤り。1 行でも誤りがあれば何も入れない", () => {
    const r = parseMemberCsv(
      [
        H,
        row({ email: "yamada@instyle.group", dc_monthly: "1000" }),
        row({ name: "新人", email: "new@instyle.group", role: "member", primary_shokusei: "pr", allowance_effective_on: "2026-12-01" }),
      ].join("\n"),
      ctx,
    );
    expect(r).toEqual({
      ok: false,
      errors: [
        "2 行目：手当を入れるときは allowance_effective_on を 2026-04-01 の形で入れてください",
        "3 行目：allowance_effective_on だけでは入れられません（dc_monthly・housing_monthly・commute_monthly のどれかと一緒に）",
      ],
    });
    const bad = parseMemberCsv([H, row({ email: "yamada@instyle.group", commute_monthly: "-5", allowance_effective_on: "2026-12-01" })].join("\n"), ctx);
    expect(bad).toEqual({ ok: false, errors: ["2 行目：交通費は 0 以上の整数（円）で入れてください"] });
  });
});
