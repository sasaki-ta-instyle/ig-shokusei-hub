/**
 * 職制 PL の円の出し分け（app/pl/_lib/visibility.ts と、それを使う plRows / 月別の項目）。
 * cost.viewTotal なしの人には、人件費と、引き算で人件費が出る円を出さない。収入側の円は出す。
 */
import { describe, expect, it } from "vitest";
import { pl, wallet } from "@/lib/pl";
import { plKeyVisible, summaryView, walletView } from "@/app/pl/_lib/visibility";
import { plRows, type PlRow } from "@/app/pl/_lib/rows";
import { parseMonthlyItem, visibleMonthlyItems } from "@/app/pl/_components/MonthlyPl";

const actual = pl({ budget: 1_000_000, internalSales: 200_000, agencySales: 0, laborCost: 600_000, staffLaborCost: 0, internalOrders: 100_000, externalSpend: 50_000 });
const basis = { kind: "ratio" as const, welfarePct: 15, laborSharePct: 60, missingSalary: false };
/** 代行売上に給与の負担が入らない職制の見え方（ここのテストの既定）。 */
const v = (showLabor: boolean) => ({ showLabor, agencyLaborDerived: false });
const rowsFor = (show: boolean) =>
  plRows(actual, null, { hours: "3h", cost: null }, basis, { show, hours: "40h", missingWage: false, agencyLaborDerived: false }).filter(
    (r): r is Extract<PlRow, { key: string }> => r.kind !== "section",
  );
const LABOR_DERIVED = ["laborCost", "internalOrders", "externalSpend", "expense", "profit"];

describe("plKeyVisible", () => {
  it("cost.viewTotal ありは全項目を出す", () => {
    for (const k of [...LABOR_DERIVED, "budget", "income"]) expect(plKeyVisible(k, v(true))).toBe(true);
  });
  it("does not show labor-derived yen without cost.viewTotal", () => {
    for (const k of LABOR_DERIVED) expect(plKeyVisible(k, v(false))).toBe(false);
  });
  it("収入側（予算・社内売上・外部売上・収入の計）は viewTotal なしでも出す", () => {
    for (const k of ["budget", "internalSales", "externalSales", "income"]) expect(plKeyVisible(k, v(false))).toBe(true);
  });
  it("defaults to hidden for unknown keys (fail-closed)", () => {
    expect(plKeyVisible("somethingNew", v(false))).toBe(false);
    expect(plKeyVisible("__proto__", v(false))).toBe(false);
  });
});

describe("plRows の出し分け", () => {
  it("viewTotal なし：人件費・社内外注・社外支出・支出の計・利益の実績・計画・差を出さない", () => {
    const rows = rowsFor(false);
    for (const k of LABOR_DERIVED) {
      const r = rows.find((x) => x.key === k)!;
      expect(r.actual, k).toBe("hidden");
      expect(r.diff, k).toBeNull();
    }
    // どの行にも人件費・支出・利益の数字が残っていない
    const numbers = rows.flatMap((r) => [r.plan, r.actual, r.diff]).filter((v): v is number => typeof v === "number");
    for (const v of [actual.laborCost, actual.expense, actual.profit, actual.internalOrders, actual.externalSpend]) {
      expect(numbers).not.toContain(v);
    }
  });
  it("viewTotal なしでも収入側は数字のまま", () => {
    const rows = rowsFor(false);
    expect(rows.find((r) => r.key === "budget")!.actual).toBe(1_000_000);
    expect(rows.find((r) => r.key === "internalSales")!.actual).toBe(200_000);
    expect(rows.find((r) => r.key === "income")!.actual).toBe(1_200_000);
    expect(rows.find((r) => r.key === "laborCost")!.note).toContain("40h");
  });
  it("viewTotal ありは全部数字", () => {
    const rows = rowsFor(true);
    expect(rows.find((r) => r.key === "laborCost")!.actual).toBe(600_000);
    expect(rows.find((r) => r.key === "profit")!.actual).toBe(450_000);
  });
});

describe("walletView", () => {
  const w = wallet({ budget: 1_000_000, used: { labor: 600_000, staff: 0, orders: 100_000, external: 50_000 }, committed: { labor: 100_000, staff: 0, orders: 0, external: 0 } });
  it("does not pass used / committed / remaining without cost.viewTotal", () => {
    const v = walletView(w, false);
    expect(v).toEqual({ kind: "budgetOnly", budget: 1_000_000 });
    expect(JSON.stringify(v)).not.toContain(String(w.remaining));
  });
  it("viewTotal ありは財布をそのまま", () => {
    expect(walletView(w, true)).toEqual({ kind: "full", wallet: w });
  });
});

describe("summaryView（全職制の要約）", () => {
  const d = {
    budget: 1_000_000,
    idealBudget: 900_000,
    gapToRatio: 100_000,
    shortOfLabor: 20_000,
    internalSales: 200_000,
    agencySales: 0,
    laborCost: 600_000,
    laborHours: 40,
    profit: 450_000,
    remaining: 250_000,
    planDiff: -10_000,
  };
  it("does not show labor cost / profit / remaining / plan diff / gap without cost.viewTotal", () => {
    const s = summaryView(d, v(false));
    expect(s.laborCost).toBeNull();
    expect(s.profit).toBeNull();
    expect(s.remaining).toBeNull();
    expect(s.planDiff).toBeNull();
    expect(s.gapToRatio).toBeNull();
    expect(s.shortOfLabor).toBeNull();
  });
  it("viewTotal なしでも予算・社内売上・時間と「人件費より少ない」の事実は出す", () => {
    const s = summaryView(d, v(false));
    expect([s.budget, s.idealBudget, s.internalSales, s.laborHours, s.isShortOfLabor]).toEqual([1_000_000, 900_000, 200_000, 40, true]);
  });
  it("viewTotal ありは全部", () => {
    const s = summaryView(d, v(true));
    expect([s.laborCost, s.profit, s.remaining, s.planDiff, s.gapToRatio, s.shortOfLabor]).toEqual([600_000, 450_000, 250_000, -10_000, 100_000, 20_000]);
  });
});

describe("月別の項目", () => {
  it("viewTotal なしは収入側の項目だけ", () => {
    expect(visibleMonthlyItems(v(false)).map((i) => i.key)).toEqual(["income", "budget", "internalSales", "agencySales"]);
  });
  it("does not open a labor-derived tab from the URL without cost.viewTotal", () => {
    for (const k of LABOR_DERIVED) expect(parseMonthlyItem(k, v(false))).toBe("income");
    expect(parseMonthlyItem(undefined, v(false))).toBe("income");
  });
  it("viewTotal ありは利益が既定、全項目を開ける", () => {
    expect(parseMonthlyItem(undefined, v(true))).toBe("profit");
    expect(parseMonthlyItem("laborCost", v(true))).toBe("laborCost");
  });
});
