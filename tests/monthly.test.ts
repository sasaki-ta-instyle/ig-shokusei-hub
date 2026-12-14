/**
 * 月別の PL（職制 PL 雛形の「月ごとの計画・実績・前年」）と月の小道具。
 */
import { describe, expect, it } from "vitest";
import {
  allocate,
  computeShokuseiPl,
  fiscalYearOf,
  halfOf,
  monthIndexClamped,
  monthlyActual,
  monthlyBudget,
  periodMonths,
  shiftMonth,
  sumPl,
  type ShokuseiPlInput,
} from "@/lib/pl";
import { flatWage } from "./flat-wage";

const MAN = 10_000;
const PR = 2;
const CR = 1;
const MEBIUS = 10;
const MONTHS = periodMonths("2026-10-01", "2027-03-31");

function input(over: Partial<ShokuseiPlInput> = {}): ShokuseiPlInput {
  return {
    shokuseiId: PR,
    wageOf: flatWage,
    basis: { kind: "ratio", salaryByMonth: null, welfarePct: 15, laborSharePct: 50 },
    companies: [{ id: MEBIUS, businessType: "cosme", salesBudget: 80_000 * MAN }],
    ratios: [{ businessType: "cosme", ratioPct: 1.5, mediaPct: 0 }],
    assignments: [{ companyId: MEBIUS, startMonth: 1, endMonth: 6 }],
    tasks: [
      { id: 1, requesterShokuseiId: PR, receiverShokuseiId: CR, companyId: MEBIUS, orderAmount: 120 * MAN, acceptedAt: "2026-12-07", canceled: false, dueDate: null },
      { id: 2, requesterShokuseiId: CR, receiverShokuseiId: PR, companyId: MEBIUS, orderAmount: 30 * MAN, acceptedAt: "2027-01-22", canceled: false, dueDate: null },
    ],
    logs: [
      { memberId: 1, shokuseiId: PR, companyId: MEBIUS, weekStart: "2026-10-05", hours: 10, overtimeHours: 0 },
      { memberId: 1, shokuseiId: PR, companyId: MEBIUS, weekStart: "2026-11-30", hours: 7.5, overtimeHours: 0 }, // 週の月曜で 11 月
      { memberId: 2, shokuseiId: PR, companyId: MEBIUS, weekStart: "2027-03-29", hours: 2.5, overtimeHours: 0 },
    ],
    expenses: [
      { shokuseiId: PR, companyId: MEBIUS, kind: "other", status: "paid", amount: 40 * MAN, spentOn: "2026-11-20" },
      { shokuseiId: PR, companyId: MEBIUS, kind: "media", status: "paid", amount: 99 * MAN, spentOn: "2026-11-20" },
      { shokuseiId: PR, companyId: MEBIUS, kind: "tool", status: "committed", amount: 10 * MAN, spentOn: "2027-02-10" },
    ],
    today: "2027-03-31",
    asOfWeekStart: "2027-03-29",
    periodEnd: "2027-03-31",
    ...over,
  };
}

describe("月の小道具", () => {
  it("期の 6 か月・前年・年度・上期下期", () => {
    expect(MONTHS).toEqual(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
    expect(shiftMonth("2027-01", -12)).toBe("2026-01");
    expect(shiftMonth("2026-10", -6)).toBe("2026-04");
    expect(fiscalYearOf("2027-03")).toBe(2026);
    expect(fiscalYearOf("2026-04")).toBe(2026);
    expect(halfOf("2026-10")).toBe("下期");
    expect(halfOf("2026-09")).toBe("上期");
  });

  it("期の外の日付は端の月に寄せる", () => {
    expect(monthIndexClamped(MONTHS, "2026-09-30")).toBe(0);
    expect(monthIndexClamped(MONTHS, "2027-04-01")).toBe(5);
    expect(monthIndexClamped(MONTHS, "2027-01-15")).toBe(3);
  });

  it("allocate：合計が必ず一致し、重み 0 には配らない", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(allocate(10, [0, 1, 0, 1])).toEqual([0, 5, 0, 5]);
    expect(allocate(0, [0, 0])).toEqual([0, 0]);
    expect(() => allocate(1, [0, 0])).toThrow();
  });
});

describe("月別の予算収入", () => {
  it("通期担当は 6 か月に均等（1,200 万 → 月 200 万）", () => {
    expect(monthlyBudget(input(), MONTHS)).toEqual(Array(6).fill(200 * MAN));
  });

  it("担当が 2〜4 か月目だけなら、その 3 か月に置く（合計は期の予算）", () => {
    const i = input({ assignments: [{ companyId: MEBIUS, startMonth: 2, endMonth: 4 }] });
    const b = monthlyBudget(i, MONTHS);
    expect(b).toEqual([0, 200 * MAN, 200 * MAN, 200 * MAN, 0, 0]);
    expect(b.reduce((s, v) => s + v, 0)).toBe(computeShokuseiPl(i).budget.total);
  });

  it("割り切れない予算も、月の合計は期の予算に一致する", () => {
    const i = input({ companies: [{ id: MEBIUS, businessType: "cosme", salesBudget: 1_000_001 }] });
    expect(monthlyBudget(i, MONTHS).reduce((s, v) => s + v, 0)).toBe(computeShokuseiPl(i).budget.total);
  });
});

describe("月別の実績", () => {
  const i = input();
  const r = computeShokuseiPl(i);
  const m = monthlyActual(i, r, MONTHS);

  it("社内外注・社内売上は検収日の月、社外支出は支払日の月（媒体費は入れない）", () => {
    expect(m.map((x) => x.internalOrders)).toEqual([0, 0, 120 * MAN, 0, 0, 0]);
    expect(m.map((x) => x.internalSales)).toEqual([0, 0, 0, 30 * MAN, 0, 0]);
    expect(m.map((x) => x.externalSpend)).toEqual([0, 40 * MAN, 0, 0, 0, 0]);
  });

  it("人件費はログの週の月曜の月", () => {
    expect(m.map((x) => x.laborCost)).toEqual([5 * MAN, 3.75 * MAN, 0, 0, 0, 1.25 * MAN]);
  });

  it("月の合計 = 期の実績（利益も一致）", () => {
    expect(sumPl(m)).toEqual(r.actual);
  });

  it("6 か月でない期は止める", () => {
    expect(() => monthlyActual(i, r, MONTHS.slice(0, 5))).toThrow();
  });
});
