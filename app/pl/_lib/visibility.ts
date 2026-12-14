/**
 * 職制 PL の円のうち、cost.viewTotal（admin・自職制の chief/lead）が無い人に出さないものを決める。
 * 方針：メンバーには時間だけ。人件費そのものに加えて、引き算で人件費が出てしまう円（支出の計・利益・社内外注・社外支出・財布の使った/約束済み/残り）も出さない。
 * 収入側（予算・社内売上・外部売上・収入の計）は出す。ただし予算を今の人件費から出す期（budget_basis = labor）は、
 * 予算 = 人件費（法定福利費込み）÷ 人件費の割合 なので、予算と収入の計も伏せる（給与の合計が逆算できるため）。社内オーダーの明細・依頼の流れは合意した金額なので出す（ページ側で表示）。
 * ページ・CSV・ホームはここの判定だけを使う（画面ごとに伏せる項目を書き分けない）。
 */
import type { PlResult, Wallet } from "@/lib/pl";

/** cost.viewTotal なしで伏せる PL の項目。 */
const LABOR_DERIVED_KEYS: ReadonlySet<string> = new Set<keyof PlResult>([
  "laborCost",
  "internalOrders",
  "externalSpend",
  "expense",
  "profit",
]);

/** 予算を今の人件費から出す期に、cost.viewTotal なしで追加で伏せる項目。 */
const BUDGET_DERIVED_KEYS: ReadonlySet<string> = new Set(["budget", "income"]);

/** 見る人に出せる円。labor = cost.viewTotal、budget = 予算の円を出せるか（moneyVisibility で作る）。 */
export type MoneyVisibility = { readonly labor: boolean; readonly budget: boolean };

/** 予算の円は、cost.viewTotal があるか、予算が人件費から出ていない期なら出す。 */
export function moneyVisibility(showLabor: boolean, budgetBasis: "ratio" | "labor"): MoneyVisibility {
  return { labor: showLabor, budget: showLabor || budgetBasis !== "labor" };
}

/** PL の項目（PlResult のキー・外部売上・共通費）を、見る人に円で出してよいか。知らないキーは出さない。 */
export function plKeyVisible(key: string, vis: MoneyVisibility): boolean {
  if (vis.labor) return true;
  if (LABOR_DERIVED_KEYS.has(key)) return false;
  if (BUDGET_DERIVED_KEYS.has(key) && !vis.budget) return false;
  return KNOWN_KEYS.has(key);
}
const KNOWN_KEYS: ReadonlySet<string> = new Set(["budget", "internalSales", "externalSales", "income", "commonCost"]);

/** 財布の見え方。cost.viewTotal なしは予算だけ（使った・約束済み・残りは人件費を含むので出さない）。予算も出せない期は null。 */
export type WalletView = { kind: "full"; wallet: Wallet } | { kind: "budgetOnly"; budget: number | null };
export function walletView(w: Wallet, vis: MoneyVisibility): WalletView {
  if (vis.labor) return { kind: "full", wallet: w };
  return { kind: "budgetOnly", budget: vis.budget ? w.budget : null };
}

/** 全職制の要約の 1 行。null = 出さない（画面は「—」）。 */
export type SummaryIn = {
  budget: number;
  idealBudget: number;
  gapToRatio: number | null;
  shortOfLabor: number | null;
  internalSales: number;
  laborCost: number;
  laborHours: number;
  profit: number;
  remaining: number;
  planDiff: number | null;
};
export type SummaryView = {
  /** 予算を今の人件費から出す期で cost.viewTotal なしなら null。 */
  budget: number | null;
  idealBudget: number;
  internalSales: number;
  laborHours: number;
  /** 以下は cost.viewTotal なしなら null。 */
  gapToRatio: number | null;
  shortOfLabor: number | null;
  laborCost: number | null;
  profit: number | null;
  remaining: number | null;
  planDiff: number | null;
  /** 予算が人件費を下回っているか（額は出さずに事実だけ出す）。 */
  isShortOfLabor: boolean;
};
export function summaryView(d: SummaryIn, vis: MoneyVisibility): SummaryView {
  const showLabor = vis.labor;
  const base = {
    budget: vis.budget ? d.budget : null,
    idealBudget: d.idealBudget,
    internalSales: d.internalSales,
    laborHours: d.laborHours,
    isShortOfLabor: d.shortOfLabor !== null && d.shortOfLabor > 0,
  };
  if (showLabor) {
    return { ...base, gapToRatio: d.gapToRatio, shortOfLabor: d.shortOfLabor, laborCost: d.laborCost, profit: d.profit, remaining: d.remaining, planDiff: d.planDiff };
  }
  return { ...base, gapToRatio: null, shortOfLabor: null, laborCost: null, profit: null, remaining: null, planDiff: null };
}
