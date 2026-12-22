/**
 * 期（管理 → 期）のフォームのうち、目標シートの入力期限の検証。
 * - 欄が無い（送られていない）：undefined ＝ 今の値を変えない
 * - 空：null ＝ 期限なし（毎朝の通知に目標シートの未入力を出さない）
 * - それ以外は 'YYYY-MM-DD' の実在する日だけを受ける（fail-closed。読めない値を黙って「期限なし」にしない）
 */
import * as v from "@/lib/validate";

export const GOAL_DUE_DATE_FIELD = "goalDueDate";

export function parseGoalDueDate(src: FormData | Record<string, unknown>): string | null | undefined {
  const raw = src instanceof FormData ? src.get(GOAL_DUE_DATE_FIELD) : Object.hasOwn(src, GOAL_DUE_DATE_FIELD) ? src[GOAL_DUE_DATE_FIELD] : undefined;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string" && raw.trim() === "") return null;
  return v.isoDate(src, GOAL_DUE_DATE_FIELD, "目標シートの入力期限");
}
