/**
 * 社内外注（オーダー）の集計。
 * - 依頼元 = タスクが属するプロジェクトの職制（TaskIn.requesterShokuseiId）
 * - 受け手 = receiver_shokusei_id（null か依頼元と同じなら自職制内。お金は動かない）
 * - 検収済み（accepted_at あり）で支払い確定。未検収は依頼元の「約束済み」（中止したものは除く）
 */
import type { TaskIn } from "./types";

export function isInternalOrder(t: TaskIn): boolean {
  return t.receiverShokuseiId !== null && t.receiverShokuseiId !== t.requesterShokuseiId;
}

const amountOf = (t: TaskIn) => t.orderAmount ?? 0;

/** 社内売上：受け手としてその職制が受けた、検収済みのオーダー金額の合計。 */
export function internalSales(tasks: readonly TaskIn[], shokuseiId: number): number {
  return tasks
    .filter((t) => isInternalOrder(t) && t.receiverShokuseiId === shokuseiId && t.acceptedAt !== null)
    .reduce((s, t) => s + amountOf(t), 0);
}

/** 社内外注：依頼元としてその職制が他職制に頼んだ、検収済みのオーダー金額の合計。 */
export function internalOrders(tasks: readonly TaskIn[], shokuseiId: number): number {
  return tasks
    .filter((t) => isInternalOrder(t) && t.requesterShokuseiId === shokuseiId && t.acceptedAt !== null)
    .reduce((s, t) => s + amountOf(t), 0);
}

/** 社内外注の約束済み：依頼元として頼んだが、まだ検収していない金額の合計（中止したものは除く）。 */
export function internalOrdersCommitted(tasks: readonly TaskIn[], shokuseiId: number): number {
  return tasks
    .filter((t) => isInternalOrder(t) && t.requesterShokuseiId === shokuseiId && t.acceptedAt === null && !t.canceled)
    .reduce((s, t) => s + amountOf(t), 0);
}
