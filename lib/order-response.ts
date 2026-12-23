/**
 * 社内の依頼（オーダー）の返事（純関数。docs/spec.md §2 tasks・§5 /p/[id]）。
 *
 * 他の職制に頼んだタスクは、受け手の職制が「受ける」と返事をして初めて、受け手の仕事になる（主が決まる）。
 * - none：依頼ではない（receiver_shokusei_id が null）
 * - pending：返事待ち（頼んだ・頼み直したまま）
 * - received：受けた（received_at あり）。検収できるのはこの状態だけ
 * - returned：相談中（受け手が「相談する」でひとこと付けて返した。received_at は空）
 *
 * 依頼元が合意の中身（金額・受け手・締め切り）を変えたら返事は取り消し、返事待ちに戻す。タイトル・KPI などは戻さない。
 * お金（約束済み・検収）は返事にかかわらず今までどおり lib/pl/orders.ts で数える（返事待ちでも約束済みに入る）。
 */
import { addDays } from "@/lib/onoff/dates";
import type { NotifyDayFn } from "@/lib/notify/reminder";

export const ORDER_RESPONSES = ["none", "pending", "received", "returned"] as const;
export type OrderResponse = (typeof ORDER_RESPONSES)[number];

export type OrderResponseIn = {
  receiverShokuseiId: number | null;
  receivedAt: string | null;
  returnedAt: string | null;
};

export function orderResponseOf(t: OrderResponseIn): OrderResponse {
  if (t.receiverShokuseiId === null) return "none";
  if (t.receivedAt !== null) return "received";
  if (t.returnedAt !== null) return "returned";
  return "pending";
}

export function assertNever(x: never): never {
  throw new Error(`unexpected value: ${String(x)}`);
}

/** 画面に出す返事の名前（none は出さない）。 */
export function orderResponseLabel(r: OrderResponse): string | null {
  switch (r) {
    case "none":
      return null;
    case "pending":
      return "返事待ち";
    case "received":
      return "受けた";
    case "returned":
      return "相談中";
    default:
      return assertNever(r);
  }
}

/** 返事のバッジの色（lib/status.ts の BadgeTone）。 */
export function orderResponseTone(r: Exclude<OrderResponse, "none">): "warning" | "info" | "error" {
  switch (r) {
    case "pending":
      return "warning";
    case "received":
      return "info";
    case "returned":
      return "error";
    default:
      return assertNever(r);
  }
}

/** 返事の列の値（DB に書く形）。 */
export type OrderResponseFields = {
  receivedAt: string | null;
  returnedAt: string | null;
  returnNote: string | null;
  orderSentAt: string | null;
};

/** 返事待ちにする（頼んだ・頼み直した日 = today）。 */
export function pendingFields(today: string): OrderResponseFields {
  return { receivedAt: null, returnedAt: null, returnNote: null, orderSentAt: today };
}

/** 依頼でなくする（依頼の取り消し）。 */
export const NO_ORDER_FIELDS: OrderResponseFields = { receivedAt: null, returnedAt: null, returnNote: null, orderSentAt: null };

/**
 * 依頼元が変えたあとに、返事を返事待ちに戻すか。
 * 依頼でなかったものを頼んだとき（受け手 null → 職制）、受け手・金額・締め切りのどれかが変わったときに戻す。
 * 依頼でなくなる（受け手が null になる）ときは false（呼ぶ側が NO_ORDER_FIELDS にする）。
 */
export function resetsOrderResponse(
  before: { receiverShokuseiId: number | null; orderAmount: number | null; dueDate: string | null },
  after: { receiverShokuseiId: number | null; orderAmount: number | null; dueDate: string | null },
): boolean {
  if (after.receiverShokuseiId === null) return false;
  return (
    before.receiverShokuseiId !== after.receiverShokuseiId || before.orderAmount !== after.orderAmount || before.dueDate !== after.dueDate
  );
}

/** 受ける：返事待ち・相談中のものだけ。理由があれば利用者向けの文言（できるなら null）。 */
export function receiveBlockReason(t: OrderResponseIn & { status: string; acceptedAt: string | null }): string | null {
  const r = orderResponseOf(t);
  switch (r) {
    case "none":
      return "他の職制から頼まれたタスクだけ受けられます";
    case "received":
      return "もう受けています";
    case "pending":
    case "returned":
      return t.status === "canceled" ? "中止になった依頼は受けられません" : null;
    default:
      return assertNever(r);
  }
}

/** 相談する：返事待ちのものだけ（受けたあとは、依頼元と話して変えてもらう）。 */
export function returnBlockReason(t: OrderResponseIn & { status: string }): string | null {
  const r = orderResponseOf(t);
  switch (r) {
    case "none":
      return "他の職制から頼まれたタスクだけ相談できます";
    case "received":
      return "受けた依頼は相談に戻せません。依頼元と話して中身を変えてもらってください";
    case "returned":
      return "もう相談中です";
    case "pending":
      return t.status === "canceled" ? "中止になった依頼は相談できません" : null;
    default:
      return assertNever(r);
  }
}

/** 検収：受けた依頼だけ（返事待ち・相談中は検収できない）。 */
export function acceptBlockReason(t: OrderResponseIn): string | null {
  const r = orderResponseOf(t);
  switch (r) {
    case "none":
      return "他の職制に頼んだタスクだけ検収できます";
    case "pending":
      return "受け手がまだ受けていないため検収できません";
    case "returned":
      return "受け手が相談中のため検収できません。中身を決めて頼み直してください";
    case "received":
      return null;
    default:
      return assertNever(r);
  }
}

/** 返事の期限（営業日）。頼んだ日の翌営業日から数えてこの日数目までに返事をする。 */
export const ORDER_REPLY_BUSINESS_DAYS = 3;

/** 返事の期限の日 = 頼んだ日の後の ORDER_REPLY_BUSINESS_DAYS 番目の送る日。 */
export function replyDueDate(sentOn: Date, isDay: NotifyDayFn, businessDays = ORDER_REPLY_BUSINESS_DAYS): Date {
  let d = sentOn;
  let n = 0;
  for (let i = 0; i < 90; i++) {
    d = addDays(d, 1);
    if (isDay(d)) n++;
    if (n >= businessDays) return d;
  }
  throw new Error("replyDueDate: 90 日先まで送る日がありません");
}

/** 返事待ちが期限を過ぎているか（今日が期限の日より後）。 */
export function replyOverdue(sentOn: Date, today: Date, isDay: NotifyDayFn, businessDays = ORDER_REPLY_BUSINESS_DAYS): boolean {
  return today > replyDueDate(sentOn, isDay, businessDays);
}
