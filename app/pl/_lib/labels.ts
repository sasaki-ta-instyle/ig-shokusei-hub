/** 社外支出の表示ラベル。値の漏れは Record<…> の型で分かる。選択肢の並びは enum の定義順。 */
import { expenseKindEnum, type ExpenseKind, type ExpenseStatus } from "@/db/schema";

export const EXPENSE_KINDS: readonly ExpenseKind[] = expenseKindEnum.enumValues;
export const EXPENSE_KIND_LABEL: Record<ExpenseKind, string> = {
  outsource: "外注",
  tool: "ツール・サブスク",
  equipment: "機材",
  media: "媒体費（預かり分）",
  other: "その他",
  staff: "派遣・業務委託・アルバイト・社長",
};

export const EXPENSE_STATUSES = ["planned", "committed", "paid"] as const satisfies readonly ExpenseStatus[];
export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  planned: "予定（約束済み）",
  committed: "発注済み（約束済み）",
  paid: "支払済み（使った）",
};
