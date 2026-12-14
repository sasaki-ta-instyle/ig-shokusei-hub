/**
 * 職制 PL の円の出し分け（app/pl/_lib/visibility.ts と、それを使う plRows / 月別の項目）。
 * cost.viewTotal なしの人には、人件費と、引き算で人件費が出る円を出さない。収入側の円は出す。
 * ただし予算を今の人件費から出す期（labor）は、予算と収入の計も出さない（給与の合計が逆算できるため）。
 */
import { describe, expect, it } from "vitest";
import { pl, wallet } from "@/lib/pl";
import { moneyVisibility, plKeyVisible, summaryView, walletView } from "@/app/pl/_lib/visibility";
import { plRows, type PlRow } from "@/app/pl/_lib/rows";
import { parseMonthlyItem, visibleMonthlyItems } from "@/app/pl/_components/MonthlyPl";

const actual = pl({ budget: 1_000_000, internalSales: 200_000, laborCost: 600_000, internalOrders: 100_000, externalSpend: 50_000 });
const basis = { kind: "ratio" as const, welfarePct: 15, laborSharePct: 60, missingSalary: false };
const rowsFor = (show: boolean) =>
  plRows(actual, null, { hours: "3h", cost: null }, basis, { show, hours: "40h", missingWage: false }).filter(
    (r): r is Extract<PlRow, { key: string }> => r.kind !== "section",
  );
/** cost.viewTotal あり／なし（一般比率の期）／なし（予算を人件費から出す期）。 */
const FULL = moneyVisibility(true, "labor");
const NO_LABOR = moneyVisibility(false, "ratio");
const NO_LABOR_LABOR_BASIS = moneyVisibility(false, "labor");
const LABOR_DERIVED = ["laborCost", "internalOrders", "externalSpend", "expense", "profit"];

describe("plKeyVisible", () => {
  it("cost.viewTotal ありは全項目を出す", () => {
    for (const k of [...LABOR_DERIVED, "budget", "income"]) expect(plKeyVisible(k, FULL)).toBe(true);
  });
  it("does not show labor-derived yen without cost.viewTotal", () => {
    for (const k of LABOR_DERIVED) expect(plKeyVisible(k, NO_LABOR)).toBe(false);
  });
  it("収入側（予算・社内売上・外部売上・収入の計）は viewTotal なしでも出す", () => {
    for (const k of ["budget", "internalSales", "externalSales", "income"]) expect(plKeyVisible(k, NO_LABOR)).toBe(true);
  });
  it("defaults to hidden for unknown keys (fail-closed)", () => {
    expect(plKeyVisible("somethingNew", NO_LABOR)).toBe(false);
    expect(plKeyVisible("__proto__", NO_LABOR)).toBe(false);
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
  const w = wallet({ budget: 1_000_000, used: { labor: 600_000, orders: 100_000, external: 50_000 }, committed: { labor: 100_000, orders: 0, external: 0 } });
  it("does not pass used / committed / remaining without cost.viewTotal", () => {
    const v = walletView(w, NO_LABOR);
    expect(v).toEqual({ kind: "budgetOnly", budget: 1_000_000 });
    expect(JSON.stringify(v)).not.toContain(String(w.remaining));
  });
  it("viewTotal ありは財布をそのまま", () => {
    expect(walletView(w, FULL)).toEqual({ kind: "full", wallet: w });
  });
});

describe("summaryView（全職制の要約）", () => {
  const d = {
    budget: 1_000_000,
    idealBudget: 900_000,
    gapToRatio: 100_000,
    shortOfLabor: 20_000,
    internalSales: 200_000,
    laborCost: 600_000,
    laborHours: 40,
    profit: 450_000,
    remaining: 250_000,
    planDiff: -10_000,
  };
  it("does not show labor cost / profit / remaining / plan diff / gap without cost.viewTotal", () => {
    const v = summaryView(d, NO_LABOR);
    expect(v.laborCost).toBeNull();
    expect(v.profit).toBeNull();
    expect(v.remaining).toBeNull();
    expect(v.planDiff).toBeNull();
    expect(v.gapToRatio).toBeNull();
    expect(v.shortOfLabor).toBeNull();
  });
  it("viewTotal なしでも予算・社内売上・時間と「人件費より少ない」の事実は出す", () => {
    const v = summaryView(d, NO_LABOR);
    expect([v.budget, v.idealBudget, v.internalSales, v.laborHours, v.isShortOfLabor]).toEqual([1_000_000, 900_000, 200_000, 40, true]);
  });
  it("viewTotal ありは全部", () => {
    const v = summaryView(d, FULL);
    expect([v.laborCost, v.profit, v.remaining, v.planDiff, v.gapToRatio, v.shortOfLabor]).toEqual([600_000, 450_000, 250_000, -10_000, 100_000, 20_000]);
  });
});

describe("月別の項目", () => {
  it("viewTotal なしは収入側の項目だけ", () => {
    expect(visibleMonthlyItems(NO_LABOR).map((i) => i.key)).toEqual(["income", "budget", "internalSales"]);
  });
  it("does not open a labor-derived tab from the URL without cost.viewTotal", () => {
    for (const k of LABOR_DERIVED) expect(parseMonthlyItem(k, NO_LABOR)).toBe("income");
    expect(parseMonthlyItem(undefined, NO_LABOR)).toBe("income");
  });
  it("viewTotal ありは利益が既定、全項目を開ける", () => {
    expect(parseMonthlyItem(undefined, FULL)).toBe("profit");
    expect(parseMonthlyItem("laborCost", FULL)).toBe("laborCost");
  });
});

describe("予算を今の人件費から出す期（budget_basis = labor）", () => {
  it("moneyVisibility：viewTotal なしなら予算も出さない、一般比率の期と viewTotal ありは出す", () => {
    expect(NO_LABOR_LABOR_BASIS).toEqual({ labor: false, budget: false });
    expect(NO_LABOR).toEqual({ labor: false, budget: true });
    expect(FULL).toEqual({ labor: true, budget: true });
  });
  it("does not show budget or income without cost.viewTotal when the budget comes from salaries", () => {
    for (const k of ["budget", "income", ...LABOR_DERIVED]) expect(plKeyVisible(k, NO_LABOR_LABOR_BASIS), k).toBe(false);
    expect(plKeyVisible("internalSales", NO_LABOR_LABOR_BASIS)).toBe(true);
  });
  it("plRows：予算と収入の計の数字が残らない", () => {
    const rows = plRows(actual, null, null, { ...basis, kind: "labor" }, { show: false, hours: "40h", missingWage: false }).filter(
      (r): r is Extract<PlRow, { key: string }> => r.kind !== "section",
    );
    expect(rows.find((r) => r.key === "budget")!.actual).toBe("hidden");
    expect(rows.find((r) => r.key === "income")!.actual).toBe("hidden");
    const numbers = rows.flatMap((r) => [r.plan, r.actual, r.diff]).filter((v): v is number => typeof v === "number");
    expect(numbers).not.toContain(actual.budget);
    expect(numbers).not.toContain(actual.income);
    expect(rows.find((r) => r.key === "internalSales")!.actual).toBe(200_000);
  });
  it("walletView / summaryView：予算の円を渡さない", () => {
    const w = wallet({ budget: 1_000_000, used: { labor: 600_000, orders: 0, external: 0 }, committed: { labor: 0, orders: 0, external: 0 } });
    expect(walletView(w, NO_LABOR_LABOR_BASIS)).toEqual({ kind: "budgetOnly", budget: null });
    const v = summaryView(
      { budget: 1_000_000, idealBudget: 900_000, gapToRatio: 100_000, shortOfLabor: null, internalSales: 0, laborCost: 600_000, laborHours: 40, profit: 0, remaining: 0, planDiff: null },
      NO_LABOR_LABOR_BASIS,
    );
    expect(v.budget).toBeNull();
    expect(v.laborCost).toBeNull();
  });
  it("月別：予算・収入の計のタブを URL からも開けない", () => {
    expect(visibleMonthlyItems(NO_LABOR_LABOR_BASIS).map((i) => i.key)).toEqual(["internalSales"]);
    expect(parseMonthlyItem("budget", NO_LABOR_LABOR_BASIS)).toBe("internalSales");
    expect(parseMonthlyItem("income", NO_LABOR_LABOR_BASIS)).toBe("internalSales");
  });
});
