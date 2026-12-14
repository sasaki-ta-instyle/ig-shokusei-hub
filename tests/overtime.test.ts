/**
 * 残業・プロジェクトの時間予算と KPI（lib/pl/overtime）と、実際の給与の時給で数える人件費（lib/pl/labor・pl・monthly）。
 */
import { describe, expect, it } from "vitest";
import {
  computeShokuseiPl,
  kpiBreakdown,
  laborCommitted,
  laborCost,
  monthlyActual,
  monthlyOvertime,
  overtimeError,
  periodMonths,
  projectHoursSummary,
  recentWeeklyAverageCost,
  type ShokuseiPlInput,
  type SummaryTaskIn,
  type Wage,
  type WorkLogIn,
  type WorkRule,
} from "@/lib/pl";

const RULES: WorkRule[] = [
  { effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" },
  { effectiveOn: "2027-04-01", startTime: "10:30", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 8, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" },
];

describe("月の残業と固定残業（monthlyOvertime）", () => {
  const logs = [
    { weekStart: "2026-11-02", overtimeHours: 4 },
    { weekStart: "2026-11-30", overtimeHours: 3.5 }, // 週の月曜で 11 月
    { weekStart: "2026-12-07", overtimeHours: 2 },
  ];

  it("月曜の月で足し、固定残業までの残りを出す", () => {
    expect(monthlyOvertime(logs, RULES, "2026-11")).toEqual({ month: "2026-11", overtimeHours: 7.5, fixedHours: 11, remainingHours: 3.5, exceeded: false });
  });

  it("固定残業を超えたら exceeded、残りは負", () => {
    const over = [...logs, { weekStart: "2026-11-16", overtimeHours: 4 }];
    expect(monthlyOvertime(over, RULES, "2026-11")).toMatchObject({ overtimeHours: 11.5, remainingHours: -0.5, exceeded: true });
    // ちょうど 11h は超えていない
    expect(monthlyOvertime([{ weekStart: "2026-11-02", overtimeHours: 11 }], RULES, "2026-11").exceeded).toBe(false);
  });

  it("月の 1 日に効いている勤務ルールの固定残業を使う", () => {
    expect(monthlyOvertime([], RULES, "2027-04").fixedHours).toBe(8);
  });

  it("勤務ルールが無い月は判定しない（超過にもしない）", () => {
    expect(monthlyOvertime([{ weekStart: "2026-03-02", overtimeHours: 20 }], RULES, "2026-03")).toEqual({
      month: "2026-03",
      overtimeHours: 20,
      fixedHours: null,
      remainingHours: null,
      exceeded: false,
    });
  });
});

const task = (over: Partial<SummaryTaskIn>): SummaryTaskIn => ({ kpi: "KPI", judgement: null, status: "doing", estimatedHours: null, ...over });

describe("1 行のうち残業の検証（overtimeError）", () => {
  it("0〜その行の時間、0.5 刻みなら通す", () => {
    expect([overtimeError(8, 0), overtimeError(8, 2.5), overtimeError(8, 8)]).toEqual([null, null, null]);
  });
  it("時間を超える・負・0.5 刻みでないものは止める", () => {
    expect(overtimeError(3, 3.5)).toMatch(/時間以下/);
    expect(overtimeError(3, -0.5)).toMatch(/0 以上/);
    expect(overtimeError(3, 0.3)).toMatch(/0\.5 刻み/);
    expect(overtimeError(3, Number.NaN)).toMatch(/0 以上/);
  });
});

describe("KPI の内訳と達成率（kpiBreakdown）", () => {
  it("期待以上・どおり・届かず・未判定。達成率 =（期待以上 ＋ どおり）÷ 判定済み", () => {
    const k = kpiBreakdown([
      task({ judgement: "above" }),
      task({ judgement: "meet" }),
      task({ judgement: "meet" }),
      task({ judgement: "below" }),
      task({}), // 未判定
      task({ kpi: null }), // KPI なしは未判定に数えない
      task({ kpi: "  " }),
      task({ judgement: "above", status: "canceled" }), // 中止は数えない
    ]);
    expect(k).toEqual({ above: 1, meet: 2, below: 1, unjudged: 1, judged: 4, achievementRate: 0.75 });
  });

  it("判定済みが 0 なら達成率は null（0% と区別する）", () => {
    expect(kpiBreakdown([task({})]).achievementRate).toBeNull();
  });
});

describe("プロジェクトの時間予算（projectHoursSummary）", () => {
  const logs = [
    { hours: 10, overtimeHours: 2, approved: true },
    { hours: 6.5, overtimeHours: 0.5, approved: true },
    { hours: 3, overtimeHours: 1, approved: false },
  ];
  const tasks = [task({ estimatedHours: 8 }), task({ estimatedHours: 12.5 }), task({ estimatedHours: 40, status: "canceled" })];

  it("使った時間・残業は承認済みだけ。消化率・残り・見込みの合計（中止を除く）", () => {
    const s = projectHoursSummary({ budgetHours: 40, logs, tasks });
    expect(s).toMatchObject({ budgetHours: 40, usedHours: 16.5, overtimeHours: 2.5, pendingHours: 3, remainingHours: 23.5, estimatedHours: 20.5 });
    expect(s.consumptionPct).toBeCloseTo(41.25);
    expect(s.overtimeRatio).toBeCloseTo(2.5 / 16.5);
  });

  it("予算が未設定なら消化率・残りは null。予算 0 は消化率 null・残りは負", () => {
    expect(projectHoursSummary({ budgetHours: null, logs, tasks })).toMatchObject({ consumptionPct: null, remainingHours: null });
    expect(projectHoursSummary({ budgetHours: 0, logs, tasks })).toMatchObject({ consumptionPct: null, remainingHours: -16.5 });
  });

  it("使った時間が 0 なら残業比率は null。予算を超えたら残りは負", () => {
    expect(projectHoursSummary({ budgetHours: 10, logs: [], tasks: [] })).toMatchObject({ overtimeRatio: null, usedHours: 0, consumptionPct: 0 });
    expect(projectHoursSummary({ budgetHours: 10, logs, tasks }).remainingHours).toBe(-6.5);
  });

  it("負の予算は止める", () => {
    expect(() => projectHoursSummary({ budgetHours: -1, logs, tasks })).toThrow(/budgetHours/);
  });
});

// ── 実際の給与の時給で数える人件費 ──
const PR = 2;
const W: Record<number, Wage> = {
  1: { hourly: 2000, overtimePremium: 1.25, welfarePct: 15 },
  2: { hourly: 3000, overtimePremium: 1.25, welfarePct: 15 },
};
const wageOf = (memberId: number) => (Object.hasOwn(W, memberId) ? W[memberId] : null);
const log = (o: Partial<WorkLogIn>): WorkLogIn => ({ memberId: 1, shokuseiId: PR, companyId: 10, weekStart: "2026-10-05", hours: 1, overtimeHours: 0, ...o });

describe("人件費（laborCost）", () => {
  it("ログ 1 行ずつ、メンバーの時給・残業の割増・法定福利費で数えて足す", () => {
    const r = laborCost([log({ hours: 8, overtimeHours: 2 }), log({ memberId: 2, hours: 4 }), log({ shokuseiId: 9, hours: 100 })], PR, wageOf);
    // 1：(6 × 2,000 ＋ 2 × 2,000 × 1.25) × 1.15 = 19,550、2：4 × 3,000 × 1.15 = 13,800。職制 9 のログは入れない
    expect(r).toEqual({ cost: 19550 + 13800, missingWage: false });
  });

  it("時給が無い人（報酬なし）のログは 0 円で足さず、missingWage を立てる", () => {
    expect(laborCost([log({ memberId: 3, hours: 8 }), log({ hours: 1 })], PR, wageOf)).toEqual({ cost: 2300, missingWage: true });
  });
});

describe("人件費の約束済み（直近 4 週の平均週コスト × 残り週）", () => {
  it("4 週より前のログは入れず、ログの無い週は 0 円で平均する", () => {
    const logs = [log({ weekStart: "2026-10-26", hours: 10 }), log({ weekStart: "2026-10-05", hours: 10 }), log({ weekStart: "2026-09-28", hours: 99 })];
    const avg = recentWeeklyAverageCost(logs, PR, "2026-10-26", wageOf);
    expect(avg).toEqual({ cost: (23000 * 2) / 4, missingWage: false });
    expect(laborCommitted(avg.cost, 3)).toBe(34500);
  });

  it("残り週が負なら止める", () => {
    expect(() => laborCommitted(100, -1)).toThrow();
  });
});

describe("職制 PL の人件費（computeShokuseiPl・monthlyActual）", () => {
  const input = (logs: WorkLogIn[]): ShokuseiPlInput => ({
    shokuseiId: PR,
    wageOf,
    basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
    companies: [{ id: 10, businessType: "cosme", salesBudget: 0 }],
    ratios: [],
    assignments: [],
    tasks: [],
    logs,
    expenses: [],
    today: "2027-03-31",
    asOfWeekStart: "2027-03-29",
    periodEnd: "2027-03-31",
  });

  it("人件費 = ログのコストの合計。時給なしのログは missingWage、時間は laborHours に入る", () => {
    const r = computeShokuseiPl(input([log({ hours: 8, overtimeHours: 2 }), log({ memberId: 3, hours: 5, weekStart: "2026-11-02" })]));
    expect(r.actual.laborCost).toBe(19550);
    expect(r.laborHours).toBe(13);
    expect(r.missingWage).toBe(true);
  });

  it("月別の人件費はその月のログのコストで、合計は期の人件費と一致する", () => {
    const i = input([log({ hours: 8, overtimeHours: 2 }), log({ memberId: 2, hours: 4, weekStart: "2026-11-30" }), log({ hours: 1.5, weekStart: "2027-03-29" })]);
    const r = computeShokuseiPl(i);
    const m = monthlyActual(i, r, periodMonths("2026-10-01", "2027-03-31")).map((x) => x.laborCost);
    expect(m).toEqual([19550, 13800, 0, 0, 0, 3450]);
    expect(m.reduce((s, v) => s + v, 0)).toBe(r.actual.laborCost);
  });
});
