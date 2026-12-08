/**
 * 職制 PL（spec §4）。
 * PL = 収入(予算 ＋ 社内売上) − 支出(人件費 ＋ 社内外注 ＋ 社外支出) = 利益。会社別内訳も同じ式。
 * 媒体費（預かり分）は利益に入れず、別枠で出す。
 */
import { shokuseiBudget, type ShokuseiBudget } from "./budget";
import { externalSpend } from "./expenses";
import { laborCommitted, laborCost, recentWeeklyAverageHours, remainingWeeks } from "./labor";
import { internalOrders, internalOrdersCommitted, internalSales, isInternalOrder } from "./orders";
import { NO_COMPANY, type AssignmentIn, type CompanyIn, type CompanyKey, type ExpenseIn, type RatioIn, type TaskIn, type WorkLogIn } from "./types";
import { wallet, type Wallet } from "./wallet";

/** PL の行（すべて円）。 */
export type PlLines = {
  budget: number;
  internalSales: number;
  laborCost: number;
  internalOrders: number;
  externalSpend: number;
};

export type PlResult = PlLines & {
  income: number;
  expense: number;
  profit: number;
};

export function pl(lines: PlLines): PlResult {
  const income = lines.budget + lines.internalSales;
  const expense = lines.laborCost + lines.internalOrders + lines.externalSpend;
  return { ...lines, income, expense, profit: income - expense };
}

/**
 * plan_snapshots.data の形（期初に確定した計画）。
 * version 2 は月別の計画（byMonth、期の 6 か月）を持つ。version 1 は月別が無い（byMonth = null）。
 */
export type PlPlanSnapshot = {
  version: 1 | 2;
  lines: PlLines;
  byCompany: { companyId: CompanyKey; lines: PlLines }[];
  byMonth: { month: string; lines: PlLines }[] | null;
};

export type CompanyPl = { companyId: CompanyKey } & PlResult;

export type MediaFrame = {
  /** 預かり分の予算（媒体費）。 */
  budget: number;
  paid: number;
  committed: number;
  /** 使い残し（会社に戻す分。職制の利益にしない）。 */
  unused: number;
};

export type ShokuseiPlInput = {
  shokuseiId: number;
  hourlyRate: number;
  companies: readonly CompanyIn[];
  ratios: readonly RatioIn[];
  assignments: readonly AssignmentIn[];
  /** 期内の、この職制が依頼元か受け手のタスク。 */
  tasks: readonly TaskIn[];
  /** 期内の、この職制として書かれたログ。 */
  logs: readonly WorkLogIn[];
  /** 期内の、この職制の社外支出。 */
  expenses: readonly ExpenseIn[];
  /** 財布の見込み計算の基準日 'YYYY-MM-DD'。 */
  today: string;
  /** today を含む週の月曜。 */
  asOfWeekStart: string;
  periodEnd: string;
};

export type ShokuseiPlResult = {
  budget: ShokuseiBudget;
  /** 実績の PL（社外支出は paid のみ）。 */
  actual: PlResult;
  byCompany: CompanyPl[];
  wallet: Wallet;
  media: MediaFrame;
};

const keyOf = (companyId: number | null): CompanyKey => companyId ?? NO_COMPANY;

/** 職制×期の PL・会社別内訳・財布・預かり分をまとめて出す。 */
export function computeShokuseiPl(input: ShokuseiPlInput): ShokuseiPlResult {
  const { shokuseiId: id, hourlyRate } = input;
  const budget = shokuseiBudget(input);
  const spend = externalSpend(input.expenses, id);

  const actual = pl({
    budget: budget.total,
    internalSales: internalSales(input.tasks, id),
    laborCost: laborCost(input.logs, id, hourlyRate),
    internalOrders: internalOrders(input.tasks, id),
    externalSpend: spend.paid,
  });

  // ── 会社別 ──
  const keys = new Set<CompanyKey>();
  budget.byCompany.forEach((c) => keys.add(c.companyId));
  input.tasks.filter(isInternalOrder).forEach((t) => keys.add(keyOf(t.companyId)));
  input.logs.filter((l) => l.shokuseiId === id).forEach((l) => keys.add(keyOf(l.companyId)));
  input.expenses.filter((e) => e.shokuseiId === id && e.kind !== "media").forEach((e) => keys.add(keyOf(e.companyId)));

  const byCompany: CompanyPl[] = [...keys]
    .map((key) => {
      const tasks = input.tasks.filter((t) => keyOf(t.companyId) === key);
      const logs = input.logs.filter((l) => keyOf(l.companyId) === key);
      const expenses = input.expenses.filter((e) => keyOf(e.companyId) === key);
      const result = pl({
        budget: key === NO_COMPANY ? 0 : (budget.byCompany.find((c) => c.companyId === key)?.budget ?? 0),
        internalSales: internalSales(tasks, id),
        laborCost: laborCost(logs, id, hourlyRate),
        internalOrders: internalOrders(tasks, id),
        externalSpend: externalSpend(expenses, id).paid,
      });
      return { companyId: key, ...result };
    })
    .sort((a, b) => (a.companyId === NO_COMPANY ? 1 : b.companyId === NO_COMPANY ? -1 : a.companyId - b.companyId));

  // ── 財布 ──
  const avg = recentWeeklyAverageHours(input.logs, id, input.asOfWeekStart);
  const weeksLeft = remainingWeeks(input.today, input.periodEnd);
  const w = wallet({
    budget: budget.total,
    used: { labor: actual.laborCost, orders: actual.internalOrders, external: spend.paid },
    committed: {
      labor: laborCommitted(avg, weeksLeft, hourlyRate),
      orders: internalOrdersCommitted(input.tasks, id),
      external: spend.committed,
    },
  });

  return {
    budget,
    actual,
    byCompany,
    wallet: w,
    media: {
      budget: budget.mediaTotal,
      paid: spend.mediaPaid,
      committed: spend.mediaCommitted,
      unused: budget.mediaTotal - spend.mediaPaid - spend.mediaCommitted,
    },
  };
}
