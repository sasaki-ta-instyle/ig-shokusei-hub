/**
 * 社外支出として登録した支払：paid = 使った、planned / committed = 約束済み。
 * 種類ごとに PL のどの行に入るかは EXPENSE_LINE_OF_KIND が決める（種類を足したら型でここが止まる）。
 *   staff（派遣・業務委託・アルバイト・社長）→ 社員以外の人件費（staffLaborCost）
 *   media（媒体費）               → 預かり分の別枠（利益に入れない）
 *   それ以外                       → 社外支出（externalSpend）
 */
import type { ExpenseKind } from "@/db/schema";
import type { ExpenseIn } from "./types";

/** 社外支出の登録が入る PL の行。 */
export type ExpenseLine = "externalSpend" | "staffLaborCost" | "media";

export const EXPENSE_LINE_OF_KIND: Readonly<Record<ExpenseKind, ExpenseLine>> = Object.freeze({
  outsource: "externalSpend",
  tool: "externalSpend",
  equipment: "externalSpend",
  other: "externalSpend",
  media: "media",
  staff: "staffLaborCost",
});

/** 種類の行。知らない種類は投げる（黙って社外支出に入れない）。 */
export function expenseLineOf(kind: ExpenseKind): ExpenseLine {
  if (!Object.hasOwn(EXPENSE_LINE_OF_KIND, kind)) throw new Error(`expenseLineOf: unknown expense kind ${String(kind)}`);
  return EXPENSE_LINE_OF_KIND[kind];
}

export type ExternalSpend = {
  /** 使った（paid、社外支出の行の分）。 */
  paid: number;
  /** 約束済み（planned + committed、社外支出の行の分）。 */
  committed: number;
  /** 社員以外の人件費の使った（paid、種類 staff）。 */
  staffPaid: number;
  /** 社員以外の人件費の約束済み（種類 staff）。 */
  staffCommitted: number;
  /** 媒体費の実績（paid）。 */
  mediaPaid: number;
  /** 媒体費の約束済み。 */
  mediaCommitted: number;
};

const FIELDS: Record<ExpenseLine, { paid: keyof ExternalSpend; committed: keyof ExternalSpend }> = {
  externalSpend: { paid: "paid", committed: "committed" },
  staffLaborCost: { paid: "staffPaid", committed: "staffCommitted" },
  media: { paid: "mediaPaid", committed: "mediaCommitted" },
};

export function externalSpend(expenses: readonly ExpenseIn[], shokuseiId: number): ExternalSpend {
  const out: ExternalSpend = { paid: 0, committed: 0, staffPaid: 0, staffCommitted: 0, mediaPaid: 0, mediaCommitted: 0 };
  for (const e of expenses) {
    if (e.shokuseiId !== shokuseiId) continue;
    const f = FIELDS[expenseLineOf(e.kind)];
    if (e.status === "paid") out[f.paid] += e.amount;
    else if (e.status === "planned" || e.status === "committed") out[f.committed] += e.amount;
    else throw new Error(`externalSpend: unknown status ${String(e.status)}`);
  }
  return out;
}
