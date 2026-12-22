/**
 * 職制 PL の円のうち、cost.viewTotal（admin・自職制の chief/lead）が無い人に出さないものを決める。
 * 方針：メンバーには時間だけ。人件費・社員以外の人件費そのものに加えて、引き算で人件費が出てしまう円（支出の計・利益・社内外注・社外支出・財布の使った/約束済み/残り）も出さない。
 * 収入側（予算・社内売上・外部売上・収入の計）は出す。予算は予算の出し方（一般比率／今の人件費から）にかかわらず全員に出す（spec §3）。社内オーダーの明細・依頼の流れは合意した金額なので出す（ページ側で表示）。
 * 代行売上：会社の売上の実績 × 率（sales_pct）は予算と同じく出す。給与の負担（salary_share）は人の給与から出る額なので、
 * それが入る職制（agencyLaborDerived）では、代行売上と、引き算で代行売上が出る収入の計を cost.viewTotal がある人だけに出す。
 * 社外支出の明細も支払った額なので出すが、社員以外の人件費に入る行（種類「派遣・業務委託・アルバイト・社長」）は人の報酬なので出さない（expenseDetailVisible）。
 * ページ・CSV・ホームはここの判定だけを使う（画面ごとに伏せる項目を書き分けない）。
 */
import { expenseLineOf, type PlResult, type Wallet } from "@/lib/pl";
import type { ExpenseKind } from "@/db/schema";

/**
 * 円の見え方。
 * showLabor = cost.viewTotal があるか。
 * agencyLaborDerived = この職制の代行売上に給与の負担が入る（入りうる）か（lib/pl/queries.ts の loadAgencyLaborDerived）。true 以外（不明）は伏せる側に倒す。
 */
export type PlAmountView = { showLabor: boolean; agencyLaborDerived: boolean };

/** cost.viewTotal なしで伏せる PL の項目。 */
const LABOR_DERIVED_KEYS: ReadonlySet<string> = new Set<keyof PlResult>([
  "laborCost",
  "staffLaborCost",
  "internalOrders",
  "externalSpend",
  "expense",
  "profit",
]);
/** 給与の負担が入る職制で、cost.viewTotal なしに伏せる項目（代行売上と、引き算で代行売上が出る収入の計）。 */
const AGENCY_DERIVED_KEYS: ReadonlySet<string> = new Set<keyof PlResult>(["agencySales", "income"]);
const KNOWN_KEYS: ReadonlySet<string> = new Set(["budget", "internalSales", "agencySales", "externalSales", "income", "commonCost"]);

/** PL の項目（PlResult のキー・外部売上・共通費）を、見る人に円で出してよいか。知らないキーは出さない。 */
export function plKeyVisible(key: string, view: PlAmountView): boolean {
  if (view.showLabor === true) return true;
  if (LABOR_DERIVED_KEYS.has(key)) return false;
  if (AGENCY_DERIVED_KEYS.has(key) && view.agencyLaborDerived !== false) return false;
  return KNOWN_KEYS.has(key);
}

/** 社外支出の明細の行を見る人に出してよいか。社員以外の人件費に入る種類は cost.viewTotal がある人だけ。知らない種類は投げる。 */
export function expenseDetailVisible(kind: ExpenseKind, showLabor: boolean): boolean {
  const line = expenseLineOf(kind);
  return showLabor || line !== "staffLaborCost";
}

/**
 * 代行の明細の 1 契約の円を出してよいか。給与の負担（salary_share）は cost.viewTotal がある人だけ、
 * 会社の売上の実績 × 率（sales_pct）は予算と同じく出す。知らない数え方は出さない。
 */
export function agencyContractAmountVisible(basis: string, showLabor: boolean): boolean {
  if (showLabor === true) return true;
  return basis === "sales_pct";
}

/** 財布の見え方。cost.viewTotal なしは予算だけ（使った・約束済み・残りは人件費を含むので出さない）。 */
export type WalletView = { kind: "full"; wallet: Wallet } | { kind: "budgetOnly"; budget: number };
export function walletView(w: Wallet, showLabor: boolean): WalletView {
  return showLabor ? { kind: "full", wallet: w } : { kind: "budgetOnly", budget: w.budget };
}

/** 全職制の要約の 1 行。null = 出さない（画面は「—」）。 */
export type SummaryIn = {
  budget: number;
  idealBudget: number;
  gapToRatio: number | null;
  shortOfLabor: number | null;
  internalSales: number;
  agencySales: number;
  laborCost: number;
  laborHours: number;
  profit: number;
  remaining: number;
  planDiff: number | null;
};
export type SummaryView = {
  budget: number;
  idealBudget: number;
  internalSales: number;
  laborHours: number;
  /** 給与の負担が入る職制で cost.viewTotal なしなら null。 */
  agencySales: number | null;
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
export function summaryView(d: SummaryIn, view: PlAmountView): SummaryView {
  const base = {
    budget: d.budget,
    idealBudget: d.idealBudget,
    internalSales: d.internalSales,
    laborHours: d.laborHours,
    agencySales: plKeyVisible("agencySales", view) ? d.agencySales : null,
    isShortOfLabor: d.shortOfLabor !== null && d.shortOfLabor > 0,
  };
  if (view.showLabor === true) {
    return { ...base, gapToRatio: d.gapToRatio, shortOfLabor: d.shortOfLabor, laborCost: d.laborCost, profit: d.profit, remaining: d.remaining, planDiff: d.planDiff };
  }
  return { ...base, gapToRatio: null, shortOfLabor: null, laborCost: null, profit: null, remaining: null, planDiff: null };
}
