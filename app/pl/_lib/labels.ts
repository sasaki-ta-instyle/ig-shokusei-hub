/** 社外支出の表示ラベル。値の漏れは Record<…> の型で分かる。 */
import type { ExpenseKind, ExpenseStatus } from "@/db/schema";

export const EXPENSE_KINDS = ["outsource", "tool", "equipment", "media", "other"] as const satisfies readonly ExpenseKind[];
export const EXPENSE_KIND_LABEL: Record<ExpenseKind, string> = {
  outsource: "外注",
  tool: "ツール・サブスク",
  equipment: "機材",
  media: "媒体費（預かり分）",
  other: "その他",
};

export const EXPENSE_STATUSES = ["planned", "committed", "paid"] as const satisfies readonly ExpenseStatus[];
export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  planned: "予定（約束済み）",
  committed: "発注済み（約束済み）",
  paid: "支払済み（使った）",
};
