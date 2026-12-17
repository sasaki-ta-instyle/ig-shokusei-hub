/**
 * 職制インフラ（チームで共有するもの：チームプラン・サーバ・共有アカウントなど）の月額を、職制の社外支出にする（純関数）。
 * その人のアカウント（席）に付くものは個人のツール（人件費。wage.ts）で、ここには入れない。
 *
 * - 月ごとの額 = その月の月末時点で、名前ごとに効いている最新の行の額の合計（やめたものは 0 の行）
 * - 期の各月に 1 行の社外支出（種類 tool・会社なし）として PL の入力に足す。spentOn はその月の 1 日（月別はその月に置く）
 * - 今日を含む月までは「使った」（paid）、それより後の期内の月は「約束済み」（committed）
 * - 予算・laborBudget・会社 × 職制の比率の元には入れない（社外支出なので）
 */
import { monthEnd, monthStart } from "./months";
import type { ExpenseIn } from "./types";
import { perHeadTotalOn, type PerHeadCost } from "./wage";

/** 職制インフラの 1 行（名前ごとに適用日から効く）。形と効き方は 1 人あたりの費用と同じ。 */
export type ShokuseiToolIn = PerHeadCost;

/** 月ごとの職制インフラの合計（月末時点）。 */
export function shokuseiToolMonthly(tools: readonly ShokuseiToolIn[], months: readonly string[]): number[] {
  return months.map((m) => perHeadTotalOn(tools, monthEnd(m)));
}

/** 期の各月の職制インフラを、社外支出の行にする（0 円の月は行を作らない）。today は 'YYYY-MM-DD'。 */
export function shokuseiToolExpenses(input: {
  shokuseiId: number;
  months: readonly string[];
  tools: readonly ShokuseiToolIn[];
  today: string;
}): ExpenseIn[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.today)) throw new Error(`shokuseiToolExpenses: invalid today ${input.today}`);
  const thisMonth = input.today.slice(0, 7);
  const amounts = shokuseiToolMonthly(input.tools, input.months);
  const out: ExpenseIn[] = [];
  input.months.forEach((month, i) => {
    if (amounts[i] === 0) return;
    out.push({
      shokuseiId: input.shokuseiId,
      companyId: null,
      kind: "tool",
      status: month <= thisMonth ? "paid" : "committed",
      amount: amounts[i],
      spentOn: monthStart(month),
      recurringTool: true,
    });
  });
  return out;
}

/** 社外支出のうち職制インフラ（毎月）の分。 */
export function recurringToolSpend(expenses: readonly ExpenseIn[], shokuseiId: number): { paid: number; committed: number } {
  const out = { paid: 0, committed: 0 };
  for (const e of expenses) {
    if (e.shokuseiId !== shokuseiId || e.recurringTool !== true) continue;
    if (e.status === "paid") out.paid += e.amount;
    else out.committed += e.amount;
  }
  return out;
}
