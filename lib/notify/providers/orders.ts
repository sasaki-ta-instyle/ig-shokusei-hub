/**
 * 社内の依頼（オーダー）の返事（lib/order-response.ts）。2 つの節に分ける。
 *
 * 頼まれた依頼（受け手の職制の職制長・上長へ。返事をする人）：
 * - 返事待ち：期限（頼んだ日の 3 営業日後。replyDueDate）までは毎朝、過ぎたら「期限切れ N日」（N は期限からの暦の日数）
 * - 受けたが担当が決まっていない
 * 頼んだ依頼（依頼元の持ち主へ。1 段目はプロジェクトの主、再依頼は親のオーダーの担当、いなければ依頼元の職制長）：
 * - 相談が返ってきた（ひとこと付き）
 * - まだ受けてもらっていない（返事の期限を過ぎたものだけ。期限切れ N日）
 * 中止・検収済み・アーカイブしたプロジェクトのものは載せない。非公開のプロジェクトは宛先ごとに project.view で落とす。
 */
import { and, eq, isNotNull, isNull, ne } from "drizzle-orm";
import type { ProjectRef } from "@/lib/authz";
import { daysUntil, fmtDate, parseDate } from "@/lib/onoff/dates";
import { isTaskClosed } from "@/lib/status";
import type { TaskStatus } from "@/db/schema";
import { orderResponseOf, replyDueDate, replyOverdue, type OrderResponse } from "@/lib/order-response";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { loadProjectRefs } from "../project-refs";
import { orderReceiverRecipients, orderRequesterRecipients } from "../recipients";
import type { DueStage, NotifyDayFn } from "../reminder";
import { canSeeProject } from "../visibility";

export type OpenOrder = {
  id: number;
  title: string;
  status: TaskStatus;
  response: OrderResponse;
  returnNote: string | null;
  /** 返事待ちになった日（tasks.order_sent_at）。 */
  sentOn: Date;
  assigneeMemberId: number | null;
  accepted: boolean;
  projectId: number;
  projectName: string;
  projectArchived: boolean;
  receiverShokuseiId: number;
  requesterShokuseiId: number;
  /** 依頼元でこの依頼を持つ人（1 段目はプロジェクトの主、再依頼は親のオーダーの担当）。 */
  requesterOwnerId: number | null;
  ref: ProjectRef;
};

const pad = (n: number) => String(n).padStart(9, "0");

/** 返事待ちの段：期限までは open、過ぎたら期限切れ（期限の日からの暦の日数）。 */
function pendingStage(o: OpenOrder, today: Date, isDay: NotifyDayFn): DueStage {
  if (!replyOverdue(o.sentOn, today, isDay)) return { kind: "open" };
  return { kind: "overdue", days: daysUntil(today, replyDueDate(o.sentOn, isDay)) };
}

const isOpen = (o: OpenOrder) => !o.accepted && !o.projectArchived && !isTaskClosed(o.status);

export function orderInItems(
  orders: readonly OpenOrder[],
  members: readonly NotifyMember[],
  today: Date,
  isDay: NotifyDayFn,
  shokuseiName: (id: number) => string,
  projectUrl: (id: number) => string,
): DigestItem[] {
  const out: DigestItem[] = [];
  for (const o of orders) {
    if (!isOpen(o)) continue;
    let stage: DueStage;
    let line: string;
    if (o.response === "pending") {
      stage = pendingStage(o, today, isDay);
      line = `返事待ち：${o.title}（${o.projectName}）　${shokuseiName(o.requesterShokuseiId)}から・${fmtDate(o.sentOn)}に依頼`;
    } else if (o.response === "received" && o.assigneeMemberId === null) {
      stage = { kind: "open" };
      line = `担当が決まっていない：${o.title}（${o.projectName}）　${shokuseiName(o.requesterShokuseiId)}から`;
    } else {
      continue;
    }
    const visibleTo = canSeeProject(o.ref);
    for (const id of orderReceiverRecipients(o.receiverShokuseiId, members)) {
      out.push({ recipientMemberId: id, key: `order:${o.id}`, line, url: projectUrl(o.projectId), stage, sortKey: `${o.response}#${pad(o.projectId)}#${pad(o.id)}`, visibleTo });
    }
  }
  return out;
}

export function orderOutItems(
  orders: readonly OpenOrder[],
  members: readonly NotifyMember[],
  today: Date,
  isDay: NotifyDayFn,
  shokuseiName: (id: number) => string,
  projectUrl: (id: number) => string,
): DigestItem[] {
  const out: DigestItem[] = [];
  for (const o of orders) {
    if (!isOpen(o)) continue;
    let stage: DueStage;
    let line: string;
    if (o.response === "returned") {
      stage = { kind: "open" };
      line = `相談が返ってきた：${o.title}（${o.projectName}）　${shokuseiName(o.receiverShokuseiId)}「${o.returnNote ?? ""}」`;
    } else if (o.response === "pending" && replyOverdue(o.sentOn, today, isDay)) {
      stage = pendingStage(o, today, isDay);
      line = `まだ受けてもらっていない：${o.title}（${o.projectName}）　${shokuseiName(o.receiverShokuseiId)}へ・${fmtDate(o.sentOn)}に依頼`;
    } else {
      continue;
    }
    const visibleTo = canSeeProject(o.ref);
    for (const id of orderRequesterRecipients(o, members)) {
      out.push({ recipientMemberId: id, key: `order:${o.id}`, line, url: projectUrl(o.projectId), stage, sortKey: `${o.response}#${pad(o.projectId)}#${pad(o.id)}`, visibleTo });
    }
  }
  return out;
}

/** 返事が要る・返事が返ってきた依頼を読む（2 つの節が同じ読み込みを使う。節ごとに 1 回）。 */
async function loadOpenOrders(): Promise<{ orders: OpenOrder[]; shokuseiName: (id: number) => string }> {
  const { db, schema } = await import("@/db/client");
  const { alias } = await import("drizzle-orm/pg-core");
  const T = schema.tasks;
  const P = schema.projects;
  const parent = alias(schema.tasks, "parent_task");
  const rows = await db
    .select({
      id: T.id,
      title: T.title,
      status: T.status,
      receiverShokuseiId: T.receiverShokuseiId,
      receivedAt: T.receivedAt,
      returnedAt: T.returnedAt,
      returnNote: T.returnNote,
      orderSentAt: T.orderSentAt,
      assigneeMemberId: T.assigneeMemberId,
      acceptedAt: T.acceptedAt,
      parentTaskId: T.parentTaskId,
      parentReceiverShokuseiId: parent.receiverShokuseiId,
      parentAssigneeId: parent.assigneeMemberId,
      projectId: P.id,
      projectName: P.name,
      projectShokuseiId: P.shokuseiId,
      projectOwnerId: P.ownerMemberId,
      projectStatus: P.status,
      projectArchivedAt: P.archivedAt,
      isPrivate: P.isPrivate,
    })
    .from(T)
    .innerJoin(P, eq(P.id, T.projectId))
    .leftJoin(parent, eq(parent.id, T.parentTaskId))
    .where(and(isNotNull(T.receiverShokuseiId), isNull(T.acceptedAt), ne(T.status, "canceled"), ne(P.status, "archived"), isNull(P.archivedAt)));
  const shokusei = await db.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei);
  const refs = await loadProjectRefs(rows.map((r) => ({ id: r.projectId, shokuseiId: r.projectShokuseiId, isPrivate: r.isPrivate })));
  const orders: OpenOrder[] = [];
  for (const r of rows) {
    const ref = refs.get(r.projectId);
    const sentOn = parseDate(r.orderSentAt);
    // 依頼には必ず頼んだ日がある（DB の check tasks_order_sent）。無ければ壊れているので止める
    if (!sentOn) throw new Error(`notify orders: task ${r.id} の頼んだ日（order_sent_at）がありません`);
    if (!ref || r.receiverShokuseiId === null) continue;
    const requesterShokuseiId = r.parentReceiverShokuseiId ?? r.projectShokuseiId;
    if (requesterShokuseiId === r.receiverShokuseiId) continue; // 自職制内（依頼ではない）
    orders.push({
      id: r.id,
      title: r.title,
      status: r.status,
      response: orderResponseOf(r),
      returnNote: r.returnNote,
      sentOn,
      assigneeMemberId: r.assigneeMemberId,
      accepted: r.acceptedAt !== null,
      projectId: r.projectId,
      projectName: r.projectName,
      projectArchived: r.projectStatus === "archived" || r.projectArchivedAt !== null,
      receiverShokuseiId: r.receiverShokuseiId,
      requesterShokuseiId,
      requesterOwnerId: r.parentTaskId !== null ? r.parentAssigneeId : r.projectOwnerId,
      ref,
    });
  }
  const names = new Map(shokusei.map((s) => [s.id, s.name]));
  return { orders, shokuseiName: (id) => names.get(id) ?? "—" };
}

export const ordersInProvider: DigestProvider = {
  key: "orders_in",
  title: "頼まれた依頼",
  async collect(ctx) {
    const { orders, shokuseiName } = await loadOpenOrders();
    return orderInItems(orders, ctx.members, ctx.today, ctx.isNotifyDay, shokuseiName, (id) => ctx.url(`/p/${id}`));
  },
};

export const ordersOutProvider: DigestProvider = {
  key: "orders_out",
  title: "頼んだ依頼",
  async collect(ctx) {
    const { orders, shokuseiName } = await loadOpenOrders();
    return orderOutItems(orders, ctx.members, ctx.today, ctx.isNotifyDay, shokuseiName, (id) => ctx.url(`/p/${id}`));
  },
};
