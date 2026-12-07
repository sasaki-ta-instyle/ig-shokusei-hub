/**
 * 社外支出：paid = 使った、planned / committed = 約束済み。
 * kind='media' は媒体費（預かり分）の実績として別枠にし、利益には入れない。
 */
import type { ExpenseIn } from "./types";

export type ExternalSpend = {
  /** 使った（paid、media 以外）。 */
  paid: number;
  /** 約束済み（planned + committed、media 以外）。 */
  committed: number;
  /** 媒体費の実績（paid）。 */
  mediaPaid: number;
  /** 媒体費の約束済み。 */
  mediaCommitted: number;
};

export function externalSpend(expenses: readonly ExpenseIn[], shokuseiId: number): ExternalSpend {
  const out: ExternalSpend = { paid: 0, committed: 0, mediaPaid: 0, mediaCommitted: 0 };
  for (const e of expenses) {
    if (e.shokuseiId !== shokuseiId) continue;
    const isMedia = e.kind === "media";
    if (e.status === "paid") {
      if (isMedia) out.mediaPaid += e.amount;
      else out.paid += e.amount;
    } else if (e.status === "planned" || e.status === "committed") {
      if (isMedia) out.mediaCommitted += e.amount;
      else out.committed += e.amount;
    } else {
      throw new Error(`externalSpend: unknown status ${String(e.status)}`);
    }
  }
  return out;
}
