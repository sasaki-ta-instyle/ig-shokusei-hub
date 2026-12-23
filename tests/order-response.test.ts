/**
 * 社内の依頼（オーダー）の返事：状態の決まり方・返事待ちに戻る条件・受ける／相談する／検収の可否・お金は変わらないこと・権限・毎朝の通知。
 * 例：PR のプロジェクトで「撮影」を EC に 30 万で頼む。EC の職制長・上長が「受ける」か「相談する」で返す。
 */
import { describe, expect, it } from "vitest";
import { can, type Actor, type ProjectRef } from "@/lib/authz";
import { internalOrders, internalOrdersCommitted, internalSales, type TaskIn } from "@/lib/pl";
import {
  ORDER_RESPONSES,
  acceptBlockReason,
  orderResponseLabel,
  orderResponseOf,
  pendingFields,
  receiveBlockReason,
  replyDueDate,
  replyOverdue,
  resetsOrderResponse,
  returnBlockReason,
  NO_ORDER_FIELDS,
} from "@/lib/order-response";
import { isNotifyDay, type NotifyMember } from "@/lib/notify/digest";
import { orderInItems, orderOutItems, type OpenOrder } from "@/lib/notify/providers/orders";
import type { WorkRule } from "@/lib/pl/wage";
import { isoDate, parseDate } from "@/lib/onoff/dates";

const PR = 2;
const EC = 3;
const CR = 1;
const MAN = 10_000;
const D = (s: string) => parseDate(s)!;
const RULES: WorkRule[] = [{ effectiveOn: "2026-04-01", startTime: "10:00", endTime: "18:00", breakMinutes: 60, fixedOvertimeHours: 11, overtimePremium: 1.25, summerLeaveDays: 3, yearEndFrom: "12-29", yearEndTo: "01-03" }];
const isDay = (d: Date) => isNotifyDay(d, RULES);

const order = { receiverShokuseiId: EC, receivedAt: null, returnedAt: null };

describe("返事の状態（orderResponseOf）", () => {
  it("依頼でなければ none、受けた日があれば received、相談した日だけなら returned、どちらも無ければ pending", () => {
    expect(orderResponseOf({ receiverShokuseiId: null, receivedAt: null, returnedAt: null })).toBe("none");
    expect(orderResponseOf(order)).toBe("pending");
    expect(orderResponseOf({ ...order, receivedAt: "2026-12-21" })).toBe("received");
    expect(orderResponseOf({ ...order, returnedAt: "2026-12-21" })).toBe("returned");
  });
  it("すべての状態に名前がある（none は出さない）", () => {
    expect(ORDER_RESPONSES.map(orderResponseLabel)).toEqual([null, "返事待ち", "受けた", "相談中"]);
  });
});

describe("返事待ちに戻す（resetsOrderResponse）", () => {
  const before = { receiverShokuseiId: EC, orderAmount: 30 * MAN, dueDate: "2027-01-15" };
  it("金額・受け手・締め切りが変わったら戻す", () => {
    expect(resetsOrderResponse(before, { ...before, orderAmount: 25 * MAN })).toBe(true);
    expect(resetsOrderResponse(before, { ...before, receiverShokuseiId: CR })).toBe(true);
    expect(resetsOrderResponse(before, { ...before, dueDate: "2027-01-22" })).toBe(true);
    expect(resetsOrderResponse(before, { ...before, dueDate: null })).toBe(true);
  });
  it("同じ中身の保存では戻さない（タイトル・KPI だけの変更は入力にも入らない）", () => {
    expect(resetsOrderResponse(before, { ...before })).toBe(false);
  });
  it("依頼でなかったものを頼むと返事待ちになる", () => {
    expect(resetsOrderResponse({ receiverShokuseiId: null, orderAmount: null, dueDate: null }, { ...before })).toBe(true);
  });
  it("依頼を取り消す（受け手 null）ときは戻さず、依頼の列を空にする", () => {
    expect(resetsOrderResponse(before, { ...before, receiverShokuseiId: null })).toBe(false);
    expect(NO_ORDER_FIELDS).toEqual({ receivedAt: null, returnedAt: null, returnNote: null, orderSentAt: null });
  });
  it("返事待ちの列：受けた日・相談を消し、頼んだ日を今日にする", () => {
    expect(pendingFields("2026-12-21")).toEqual({ receivedAt: null, returnedAt: null, returnNote: null, orderSentAt: "2026-12-21" });
  });
});

describe("受ける・相談する・検収の可否", () => {
  const t = (over: Partial<{ receivedAt: string | null; returnedAt: string | null; status: string; acceptedAt: string | null; receiverShokuseiId: number | null }> = {}) => ({
    ...order,
    status: "todo",
    acceptedAt: null,
    ...over,
  });
  it("受けるは返事待ち・相談中だけ", () => {
    expect(receiveBlockReason(t())).toBeNull();
    expect(receiveBlockReason(t({ returnedAt: "2026-12-21" }))).toBeNull();
    expect(receiveBlockReason(t({ receivedAt: "2026-12-21" }))).toBe("もう受けています");
    expect(receiveBlockReason(t({ receiverShokuseiId: null }))).not.toBeNull();
    expect(receiveBlockReason(t({ status: "canceled" }))).not.toBeNull();
  });
  it("相談するは返事待ちだけ（受けたあとは相談に戻せない）", () => {
    expect(returnBlockReason(t())).toBeNull();
    expect(returnBlockReason(t({ receivedAt: "2026-12-21" }))).not.toBeNull();
    expect(returnBlockReason(t({ returnedAt: "2026-12-21" }))).toBe("もう相談中です");
    expect(returnBlockReason(t({ status: "canceled" }))).not.toBeNull();
  });
  it("does not allow acceptance (検収) before the receiver has received the order", () => {
    expect(acceptBlockReason(t())).toBe("受け手がまだ受けていないため検収できません");
    expect(acceptBlockReason(t({ returnedAt: "2026-12-21" }))).not.toBeNull();
    expect(acceptBlockReason(t({ receiverShokuseiId: null }))).not.toBeNull();
    expect(acceptBlockReason(t({ receivedAt: "2026-12-21" }))).toBeNull();
  });
});

describe("お金は返事にかかわらず今までどおり", () => {
  // 返事は TaskIn に入らない（PL の式は返事を見ない）。返事待ち・相談中の依頼も、中止するまで依頼元の約束済みに入る
  const tasks: TaskIn[] = [
    { id: 1, requesterShokuseiId: PR, receiverShokuseiId: EC, companyId: null, orderAmount: 30 * MAN, acceptedAt: null, dueDate: null, canceled: false }, // 返事待ち
    { id: 2, requesterShokuseiId: PR, receiverShokuseiId: CR, companyId: null, orderAmount: 10 * MAN, acceptedAt: null, dueDate: null, canceled: false }, // 相談中
    { id: 3, requesterShokuseiId: PR, receiverShokuseiId: EC, companyId: null, orderAmount: 5 * MAN, acceptedAt: "2026-12-01", dueDate: null, canceled: false }, // 受けた・検収済み
  ];
  it("keeps pending and returned orders in the requester's committed money (約束済み)", () => {
    expect(internalOrdersCommitted(tasks, PR)).toBe(40 * MAN);
    expect(internalOrders(tasks, PR)).toBe(5 * MAN);
    expect(internalSales(tasks, EC)).toBe(5 * MAN);
  });
});

function actor(role: Actor["role"], shokusei: number, over: Partial<Actor> = {}): Actor {
  return { id: 10, name: "x", role, baseRole: role === "admin" ? "chief" : role, isAdmin: role === "admin", primaryShokuseiId: shokusei, shokuseiIds: new Set([shokusei]), subordinateIds: new Set(), ...over };
}

describe("返事の権限（task.respondOrder）", () => {
  it("受け手の職制の職制長・上長と管理者だけ", () => {
    expect(can(actor("chief", EC), "task.respondOrder", { receiverShokuseiId: EC })).toBe(true);
    expect(can(actor("lead", EC), "task.respondOrder", { receiverShokuseiId: EC })).toBe(true);
    expect(can(actor("admin", PR), "task.respondOrder", { receiverShokuseiId: EC })).toBe(true);
  });
  it("does not let a receiver-side member respond, nor the requester side's chief", () => {
    expect(can(actor("member", EC), "task.respondOrder", { receiverShokuseiId: EC })).toBe(false);
    expect(can(actor("member", EC, { canCreateProject: true }), "task.respondOrder", { receiverShokuseiId: EC })).toBe(false);
    expect(can(actor("chief", PR), "task.respondOrder", { receiverShokuseiId: EC })).toBe(false);
    expect(can(actor("lead", CR), "task.respondOrder", { receiverShokuseiId: EC })).toBe(false);
  });
});

describe("返事の期限（3 営業日）", () => {
  it("月曜に頼むと木曜が期限、金曜から期限切れ", () => {
    expect(isoDate(replyDueDate(D("2026-12-21"), isDay))).toBe("2026-12-24");
    expect(replyOverdue(D("2026-12-21"), D("2026-12-24"), isDay)).toBe(false);
    expect(replyOverdue(D("2026-12-21"), D("2026-12-25"), isDay)).toBe(true);
  });
  it("土日・年末年始休暇は数えない", () => {
    // 12/25（金）に頼む → 12/28（月）・1/4（月）・1/5（火）
    expect(isoDate(replyDueDate(D("2026-12-25"), isDay))).toBe("2027-01-05");
  });
});

describe("毎朝の通知：依頼", () => {
  const mem = (id: number, over: Partial<NotifyMember> = {}): NotifyMember => ({
    id,
    name: `M${id}`,
    slackUserId: `U${id}`,
    role: "member",
    isAdmin: false,
    isOwner: false,
    isBackoffice: false,
    archived: false,
    shokuseiIds: [PR],
    leadMemberId: null,
    ...over,
  });
  // 1 = PR の主、2 = EC の職制長、3 = EC の上長、4 = EC のメンバー、5 = PR の職制長
  const members = [mem(1), mem(2, { role: "chief", shokuseiIds: [EC] }), mem(3, { role: "lead", shokuseiIds: [EC] }), mem(4, { shokuseiIds: [EC] }), mem(5, { role: "chief" })];
  const ref: ProjectRef = { shokuseiId: PR, isPrivate: false, memberIds: [1], taskAssigneeIds: [], orderReceiverShokuseiIds: [EC] };
  const o = (over: Partial<OpenOrder>): OpenOrder => ({
    id: 7,
    title: "撮影",
    status: "todo",
    response: "pending",
    returnNote: null,
    sentOn: D("2026-12-21"),
    assigneeMemberId: null,
    accepted: false,
    projectId: 70,
    projectName: "リリース",
    projectArchived: false,
    receiverShokuseiId: EC,
    requesterShokuseiId: PR,
    requesterOwnerId: 1,
    ref,
    ...over,
  });
  const name = (id: number) => (id === PR ? "PR" : id === EC ? "EC" : "CR");
  const url = (id: number) => `https://x/p/${id}`;
  const view = (items: ReturnType<typeof orderInItems>) => items.map((i) => [i.recipientMemberId, i.stage.kind === "overdue" ? `over${i.stage.days}` : i.stage.kind, i.line]);

  it("返事待ちは受け手の職制長・上長に、期限までは見出しなし・過ぎたら期限切れ（期限からの暦の日数）", () => {
    expect(view(orderInItems([o({})], members, D("2026-12-22"), isDay, name, url))).toEqual([
      [2, "open", "返事待ち：撮影（リリース）　PRから・12/21（月）に依頼"],
      [3, "open", "返事待ち：撮影（リリース）　PRから・12/21（月）に依頼"],
    ]);
    expect(view(orderInItems([o({})], members, D("2026-12-28"), isDay, name, url)).map((x) => x[1])).toEqual(["over4", "over4"]);
  });
  it("受けたが担当が未定のものは受け手の職制長・上長に。担当が決まれば載せない", () => {
    expect(view(orderInItems([o({ response: "received" })], members, D("2026-12-22"), isDay, name, url))).toEqual([
      [2, "open", "担当が決まっていない：撮影（リリース）　PRから"],
      [3, "open", "担当が決まっていない：撮影（リリース）　PRから"],
    ]);
    expect(orderInItems([o({ response: "received", assigneeMemberId: 4 })], members, D("2026-12-22"), isDay, name, url)).toEqual([]);
  });
  it("相談が返ってきたら、依頼元の持ち主（1 段目はプロジェクトの主）に、ひとこと付きで", () => {
    expect(view(orderOutItems([o({ response: "returned", returnNote: "締め切りを延ばせますか" })], members, D("2026-12-22"), isDay, name, url))).toEqual([
      [1, "open", "相談が返ってきた：撮影（リリース）　EC「締め切りを延ばせますか」"],
    ]);
  });
  it("まだ受けてもらっていない依頼は、返事の期限を過ぎてから依頼元に", () => {
    expect(orderOutItems([o({})], members, D("2026-12-24"), isDay, name, url)).toEqual([]);
    expect(view(orderOutItems([o({})], members, D("2026-12-25"), isDay, name, url))).toEqual([[1, "over1", "まだ受けてもらっていない：撮影（リリース）　ECへ・12/21（月）に依頼"]]);
  });
  it("依頼元の持ち主がいなければ依頼元の職制の職制長へ", () => {
    expect(orderOutItems([o({ response: "returned", returnNote: "?", requesterOwnerId: null })], members, D("2026-12-22"), isDay, name, url).map((i) => i.recipientMemberId)).toEqual([5]);
    const archivedOwner = members.map((m) => (m.id === 1 ? { ...m, archived: true } : m));
    expect(orderOutItems([o({ response: "returned", returnNote: "?" })], archivedOwner, D("2026-12-22"), isDay, name, url).map((i) => i.recipientMemberId)).toEqual([5]);
  });
  it("does not notify canceled, accepted (検収済み), closed or archived-project orders", () => {
    for (const over of [{ status: "canceled" as const }, { accepted: true }, { status: "done" as const }, { projectArchived: true }]) {
      expect(orderInItems([o(over)], members, D("2026-12-28"), isDay, name, url)).toEqual([]);
      expect(orderOutItems([o(over)], members, D("2026-12-28"), isDay, name, url)).toEqual([]);
    }
  });
  it("見られないプロジェクト（非公開）は宛先ごとに project.view で落とす", () => {
    const priv = { ...ref, isPrivate: true, orderReceiverShokuseiIds: [] };
    const items = orderInItems([o({ ref: priv })], members, D("2026-12-22"), isDay, name, url);
    expect(items.every((i) => i.visibleTo!(members.find((m) => m.id === i.recipientMemberId)!) === false)).toBe(true);
  });
});
