/**
 * 社員以外の人件費（社外支出の種類「派遣・業務委託・アルバイト・社長」= staff）を社外支出から分けた行。
 * - 利益・収入・財布の合計・予算・laborBudget・shortOfLabor・会社 × 職制の比率は、分ける前と同じ数字
 * - 月別・目標（version 3）も同じ行を持つ。分ける前の確定（version 1・2）は目標を作らない（null）
 * - 円と明細の行は cost.viewTotal がある人だけ
 */
import { describe, expect, it } from "vitest";
import { expenseKindEnum, type ExpenseKind } from "@/db/schema";
import {
  computeShokuseiPl,
  EXPENSE_LINE_OF_KIND,
  expenseLineOf,
  externalSpend,
  monthlyActual,
  monthlyPlanLines,
  parsePlanSnapshot,
  periodMonths,
  planResult,
  planSnapshotFrom,
  sumPl,
  sumPlanPl,
  type ExpenseIn,
  type ShokuseiPlInput,
} from "@/lib/pl";
import { expenseDetailVisible, plKeyVisible } from "@/app/pl/_lib/visibility";
import { plRows, type PlRow } from "@/app/pl/_lib/rows";
import { visibleMonthlyItems } from "@/app/pl/_components/MonthlyPl";
import { flatWage } from "./flat-wage";

const PR = 2;
const MEBIUS = 10;
const CANELE = 11;
const MAN = 10_000;

const staffExpenses: ExpenseIn[] = [
  { shokuseiId: PR, companyId: MEBIUS, kind: "staff", status: "paid", amount: 30 * MAN, spentOn: "2026-11-25" },
  { shokuseiId: PR, companyId: null, kind: "staff", status: "planned", amount: 25 * MAN, spentOn: "2027-01-25" },
  { shokuseiId: PR, companyId: CANELE, kind: "staff", status: "committed", amount: 5 * MAN, spentOn: "2027-02-10" },
];

const baseInput = (over: Partial<ShokuseiPlInput> = {}): ShokuseiPlInput => ({
  shokuseiId: PR,
  wageOf: flatWage,
  basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
  companies: [
    { id: MEBIUS, businessType: "cosme", salesBudget: 80_000 * MAN },
    { id: CANELE, businessType: "food", salesBudget: 10_000 * MAN },
  ],
  ratios: [
    { businessType: "cosme", ratioPct: 1.5, mediaPct: 0.5 },
    { businessType: "food", ratioPct: 2, mediaPct: 0 },
  ],
  assignments: [
    { companyId: MEBIUS, startMonth: 1, endMonth: 6 },
    { companyId: CANELE, startMonth: 2, endMonth: 4 },
  ],
  tasks: [
    { id: 1, requesterShokuseiId: PR, receiverShokuseiId: 1, companyId: MEBIUS, orderAmount: 50 * MAN, acceptedAt: null, canceled: false, dueDate: null },
    { id: 2, requesterShokuseiId: PR, receiverShokuseiId: 1, companyId: MEBIUS, orderAmount: 20 * MAN, acceptedAt: "2026-12-05", canceled: false, dueDate: null },
  ],
  logs: [
    { memberId: 1, shokuseiId: PR, companyId: MEBIUS, weekStart: "2026-10-05", hours: 40, overtimeHours: 0 },
    { memberId: 1, shokuseiId: PR, companyId: CANELE, weekStart: "2026-12-14", hours: 30, overtimeHours: 2 },
  ],
  expenses: [
    { shokuseiId: PR, companyId: MEBIUS, kind: "other", status: "paid", amount: 40 * MAN, spentOn: "2026-11-20" },
    { shokuseiId: PR, companyId: MEBIUS, kind: "tool", status: "committed", amount: 10 * MAN, spentOn: "2027-02-10" },
    { shokuseiId: PR, companyId: MEBIUS, kind: "media", status: "paid", amount: 15 * MAN, spentOn: "2026-12-01" },
    ...staffExpenses,
  ],
  today: "2026-12-21",
  asOfWeekStart: "2026-12-21",
  periodEnd: "2027-03-31",
  ...over,
});

/** 同じ入力で、staff を社外支出の種類（other）に置き換えたもの = 分ける前の数え方。 */
const asBefore = (i: ShokuseiPlInput): ShokuseiPlInput => ({
  ...i,
  expenses: i.expenses.map((e) => (e.kind === "staff" ? { ...e, kind: "other" as const } : e)),
});

const BASES: [string, Partial<ShokuseiPlInput>][] = [
  ["一般比率の期", {}],
  ["今の人件費から出す期（比率は未確定）", { basis: { kind: "labor", salaryByMonth: Array(6).fill(320 * MAN), welfarePct: 15, laborSharePct: 50 } }],
  [
    "今の人件費から出す期（会社 × 職制の比率が決定済み）",
    {
      basis: { kind: "labor", salaryByMonth: Array(6).fill(320 * MAN), welfarePct: 15, laborSharePct: 50 },
      companyRatios: {
        decidedAt: "2026-10-01T00:00:00.000Z",
        decidedBy: 1,
        rows: [
          { companyId: MEBIUS, ratioPct: 3, fixedAmount: null },
          { companyId: CANELE, ratioPct: 1, fixedAmount: null },
        ],
      },
    },
  ],
];

describe("種類 → 行（fail-closed）", () => {
  it("すべての種類に行がある", () => {
    for (const k of expenseKindEnum.enumValues) expect(EXPENSE_LINE_OF_KIND[k]).toBeDefined();
    expect(expenseLineOf("staff")).toBe("staffLaborCost");
    expect(expenseLineOf("media")).toBe("media");
    for (const k of ["outsource", "tool", "equipment", "other"] as const) expect(expenseLineOf(k)).toBe("externalSpend");
  });
  it("does not put an unknown expense kind into externalSpend (throws)", () => {
    expect(() => expenseLineOf("bonus" as ExpenseKind)).toThrow();
    expect(() => expenseLineOf("__proto__" as ExpenseKind)).toThrow();
    const bad = { shokuseiId: PR, companyId: null, kind: "bonus" as ExpenseKind, status: "paid" as const, amount: 1, spentOn: "2026-11-01" };
    expect(() => externalSpend([bad], PR)).toThrow();
  });
  it("staff は社外支出から外れ、社員以外の人件費に入る", () => {
    const s = externalSpend(baseInput().expenses, PR);
    expect(s).toEqual({ paid: 40 * MAN, committed: 10 * MAN, staffPaid: 30 * MAN, staffCommitted: 30 * MAN, mediaPaid: 15 * MAN, mediaCommitted: 0 });
  });
});

describe("分ける前と同じ数字（不変）", () => {
  for (const [label, over] of BASES) {
    it(`${label}：利益・収入・支出・財布・予算・予算の出し方・会社別・預かり分は同じ`, () => {
      const input = baseInput(over);
      const now = computeShokuseiPl(input);
      const before = computeShokuseiPl(asBefore(input));

      expect(now.actual.staffLaborCost).toBe(30 * MAN);
      expect(now.actual.externalSpend + now.actual.staffLaborCost).toBe(before.actual.externalSpend);
      for (const k of ["budget", "internalSales", "laborCost", "internalOrders", "income", "expense", "profit"] as const) {
        expect(now.actual[k], k).toBe(before.actual[k]);
      }
      // 予算・laborBudget・shortOfLabor・会社 × 職制の比率
      expect(now.budget).toEqual(before.budget);
      expect(now.basis).toEqual(before.basis);
      // 財布の合計
      for (const k of ["budget", "used", "committed", "remaining"] as const) expect(now.wallet[k], k).toBe(before.wallet[k]);
      expect(now.wallet.usedBreakdown.staff).toBe(30 * MAN);
      expect(now.wallet.committedBreakdown.staff).toBe(30 * MAN);
      expect(now.wallet.usedBreakdown.external + now.wallet.usedBreakdown.staff).toBe(before.wallet.usedBreakdown.external);
      expect(now.wallet.committedBreakdown.external + now.wallet.committedBreakdown.staff).toBe(before.wallet.committedBreakdown.external);
      // 会社別
      expect(now.byCompany.map((c) => [c.companyId, c.income, c.expense, c.profit])).toEqual(
        before.byCompany.map((c) => [c.companyId, c.income, c.expense, c.profit]),
      );
      expect(now.byCompany.find((c) => c.companyId === MEBIUS)!.staffLaborCost).toBe(30 * MAN);
      expect(now.media).toEqual(before.media);
    });
  }
});

describe("月別", () => {
  const input = baseInput();
  const result = computeShokuseiPl(input);
  const months = periodMonths("2026-10-01", "2027-03-31");

  it("実績：社員以外の人件費は支払日の月。月の合計は期と一致し、利益は分ける前と同じ", () => {
    const m = monthlyActual(input, result, months);
    expect(m.map((x) => x.staffLaborCost)).toEqual([0, 30 * MAN, 0, 0, 0, 0]);
    const total = sumPl(m);
    for (const k of ["staffLaborCost", "externalSpend", "profit", "expense"] as const) expect(total[k], k).toBe(result.actual[k]);
    const before = monthlyActual(asBefore(input), computeShokuseiPl(asBefore(input)), months);
    expect(m.map((x) => x.profit)).toEqual(before.map((x) => x.profit));
  });

  it("目標：約束済みの社員以外の人件費は支払予定日の月。月の合計は目標の行と一致する（version 4）", () => {
    const lines = monthlyPlanLines(input, result, months);
    expect(lines.map((x) => x.staffLaborCost)).toEqual([0, 30 * MAN, 0, 25 * MAN, 5 * MAN, 0]);
    const s = planSnapshotFrom(result, lines.map((l, i) => ({ month: months[i], lines: l })));
    expect(s.version).toBe(4);
    expect(s.lines.staffLaborCost).toBe(60 * MAN);
    expect(s.lines.externalSpend).toBe(50 * MAN);
    expect(parsePlanSnapshot(JSON.parse(JSON.stringify(s)))).toEqual(s);
    // 分ける前の目標と利益は同じ
    const bi = asBefore(input);
    const br = computeShokuseiPl(bi);
    const bs = planSnapshotFrom(br, monthlyPlanLines(bi, br, months).map((l, i) => ({ month: months[i], lines: l })));
    expect(planResult(s).profit).toBe(planResult(bs).profit);
  });
});

describe("分ける前に確定した目標（version 1・2）", () => {
  const input = baseInput();
  const result = computeShokuseiPl(input);
  const months = periodMonths("2026-10-01", "2027-03-31");
  const v3 = planSnapshotFrom(result, monthlyPlanLines(input, result, months).map((l, i) => ({ month: months[i], lines: l })));
  const strip = ({ staffLaborCost, ...rest }: { staffLaborCost: number | null } & Record<string, unknown>) => {
    void staffLaborCost;
    return rest;
  };
  // 古い形：社員以外の人件費は社外支出に含めて保存していた
  const oldLines = (l: typeof v3.lines) => ({ ...strip(l), externalSpend: l.externalSpend + (l.staffLaborCost ?? 0) });
  const v2 = {
    version: 2,
    lines: oldLines(v3.lines),
    byCompany: v3.byCompany.map((c) => ({ companyId: c.companyId, lines: oldLines(c.lines) })),
    byMonth: v3.byMonth!.map((m) => ({ month: m.month, lines: oldLines(m.lines) })),
  };

  it("読める。社員以外の人件費は null（目標を作らない）、社外支出の目標は保存したまま、利益は同じ", () => {
    const s = parsePlanSnapshot(JSON.parse(JSON.stringify(v2)))!;
    expect(s).not.toBeNull();
    expect(s.version).toBe(2);
    expect(s.lines.staffLaborCost).toBeNull();
    expect(s.lines.externalSpend).toBe(110 * MAN);
    expect(s.byMonth!.every((m) => m.lines.staffLaborCost === null)).toBe(true);
    expect(planResult(s).profit).toBe(planResult(v3).profit);
    expect(planResult(s).expense).toBe(planResult(v3).expense);
  });

  it("月別の合計が合わない古い確定は壊れているとみなす", () => {
    const broken = JSON.parse(JSON.stringify(v2));
    broken.byMonth[1].lines.externalSpend += 1;
    expect(parsePlanSnapshot(broken)).toBeNull();
  });

  it("version 3 で社員以外の人件費が無いものは壊れているとみなす", () => {
    expect(parsePlanSnapshot({ ...JSON.parse(JSON.stringify(v2)), version: 3 })).toBeNull();
  });

  it("PL の表：社員以外の人件費の目標は「—」（none）、社外支出と社員以外の人件費の差は出さない、利益の差は出す", () => {
    const s = parsePlanSnapshot(JSON.parse(JSON.stringify(v2)))!;
    const rows = plRows(result.actual, s, null, result.basis, { show: true, hours: "70h", missingWage: false, agencyLaborDerived: false }).filter(
      (r): r is Extract<PlRow, { key: string }> => r.kind !== "section",
    );
    const staff = rows.find((r) => r.key === "staffLaborCost")!;
    expect(staff.plan).toBe("none");
    expect(staff.diff).toBeNull();
    expect(staff.note).toContain("分ける前");
    const ext = rows.find((r) => r.key === "externalSpend")!;
    expect(ext.plan).toBe(110 * MAN);
    expect(ext.diff).toBeNull();
    expect(rows.find((r) => r.key === "profit")!.diff).toBe(result.actual.profit - planResult(s).profit);
  });

  it("通期計の目標：どちらかが分ける前の確定なら社員以外の人件費は null", () => {
    const s = parsePlanSnapshot(JSON.parse(JSON.stringify(v2)))!;
    expect(sumPlanPl([s.lines, v3.lines]).staffLaborCost).toBeNull();
    expect(sumPlanPl([v3.lines, v3.lines]).staffLaborCost).toBe(120 * MAN);
  });
});

describe("見え方", () => {
  const result = computeShokuseiPl(baseInput());

  it("does not show staffLaborCost to members without cost.viewTotal", () => {
    expect(plKeyVisible("staffLaborCost", { showLabor: false, agencyLaborDerived: false })).toBe(false);
    expect(plKeyVisible("staffLaborCost", { showLabor: true, agencyLaborDerived: false })).toBe(true);
    const rows = plRows(result.actual, null, null, result.basis, { show: false, hours: "70h", missingWage: false, agencyLaborDerived: false }).filter(
      (r): r is Extract<PlRow, { key: string }> => r.kind !== "section",
    );
    const staff = rows.find((r) => r.key === "staffLaborCost")!;
    expect(staff.actual).toBe("hidden");
    expect(staff.diff).toBeNull();
    const numbers = rows.flatMap((r) => [r.plan, r.actual, r.diff]).filter((v): v is number => typeof v === "number");
    expect(numbers).not.toContain(result.actual.staffLaborCost);
    expect(visibleMonthlyItems({ showLabor: false, agencyLaborDerived: false }).map((i) => i.key)).not.toContain("staffLaborCost");
    expect(visibleMonthlyItems({ showLabor: true, agencyLaborDerived: false }).map((i) => i.key)).toContain("staffLaborCost");
  });

  it("staff expense detail rows hidden without cost.viewTotal", () => {
    expect(expenseDetailVisible("staff", false)).toBe(false);
    expect(expenseDetailVisible("staff", true)).toBe(true);
    for (const k of ["outsource", "tool", "equipment", "other", "media"] as const) expect(expenseDetailVisible(k, false), k).toBe(true);
  });

  it("defaults to throwing for an unknown expense kind in the detail (fail-closed)", () => {
    expect(() => expenseDetailVisible("bonus" as ExpenseKind, false)).toThrow();
    expect(() => expenseDetailVisible("bonus" as ExpenseKind, true)).toThrow();
  });
});
