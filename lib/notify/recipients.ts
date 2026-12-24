/**
 * 毎朝の通知の宛先（純関数）。だれに届くかの決まりはここだけに置く。
 *
 * 期日より前（7日後・3日後・今日まで）は、動かす本人だけに届ける。期限切れになったら上の人にも届ける。
 *
 * | 種類 | 期日より前 | 期限切れ |
 * |---|---|---|
 * | プロジェクト | 主 | 主 ＋ そのプロジェクトの職制の職制長・上長 |
 * | タスク | 担当者 | 担当者 ＋ プロジェクトの主 ＋ 担当者の直属の上長 |
 * | 入退社の手順 | 担当者（未定なら担当区分の全員） | 同じ（足さない。入退社は「労務・総務」の印のある人の外へ出さないため） |
 * | ログの未入力 | 本人 | 本人。期限切れが 3 営業日以上続いたら直属の上長にも |
 * | 目標シートの未入力 | 本人 | 本人 ＋ 直属の上長 |
 * | 頼まれた依頼（返事待ち・担当が未定） | 受け手の職制の職制長・上長 | 同じ |
 * | 頼んだ依頼（相談が返ってきた・まだ受けてもらっていない） | 依頼元の持ち主（1 段目はプロジェクトの主、再依頼は親のオーダーの担当。いなければ依頼元の職制の職制長） | 同じ |
 * | 返事待ちの提案 | 提案先の職制の職制長・上長 | 同じ |
 * | 提案の返事（始めた・見送り） | 提案した人 | — |
 * | 会社DB の担当 | 担当（名前がメンバーに一致した人） | 同じ（足さない） |
 *
 * 直属の上長は members.lead_member_id。いない・アーカイブ済み・本人と同じなら足さない。
 * プロジェクトを見られるか（非公開）は宛先ごとに DigestItem.visibleTo で落とす（ここでは足すだけ）。
 */
import type { NotifyMember } from "./digest";
import type { DueStage } from "./reminder";

/** ログの未入力を上長にも知らせる、期限切れの営業日の数。 */
export const LOG_ESCALATE_BUSINESS_DAYS = 3;

/** 職制長・上長（その職制にいる chief / lead。主か兼務）。 */
export function shokuseiLeaders(members: readonly NotifyMember[], shokuseiId: number): number[] {
  return members.filter((m) => (m.role === "chief" || m.role === "lead") && m.shokuseiIds.includes(shokuseiId)).map((m) => m.id);
}

/** 直属の上長（いて、アーカイブしていなくて、本人でない）。無ければ null。 */
export function directLead(members: readonly NotifyMember[], memberId: number): number | null {
  const m = members.find((x) => x.id === memberId);
  if (!m || m.leadMemberId === null || m.leadMemberId === memberId) return null;
  const lead = members.find((x) => x.id === m.leadMemberId);
  return lead && !lead.archived ? lead.id : null;
}

const uniq = (ids: readonly (number | null)[]): number[] => [...new Set(ids.filter((x): x is number => x !== null))];

export function projectRecipients(stage: DueStage, p: { ownerMemberId: number | null; shokuseiId: number }, members: readonly NotifyMember[]): number[] {
  if (stage.kind !== "overdue") return uniq([p.ownerMemberId]);
  return uniq([p.ownerMemberId, ...shokuseiLeaders(members, p.shokuseiId)]);
}

export function taskRecipients(stage: DueStage, t: { assigneeMemberId: number | null; projectOwnerId: number | null }, members: readonly NotifyMember[]): number[] {
  if (stage.kind !== "overdue") return uniq([t.assigneeMemberId]);
  return uniq([t.assigneeMemberId, t.projectOwnerId, t.assigneeMemberId === null ? null : directLead(members, t.assigneeMemberId)]);
}

/** 入退社の手順は段にかかわらず担当者（未定なら担当区分の全員）だけ。 */
export function onoffRecipients(s: { assigneeId: number | null; teamId: number }, teamMembers: readonly { teamId: number; memberId: number }[]): number[] {
  return s.assigneeId !== null ? [s.assigneeId] : uniq(teamMembers.filter((x) => x.teamId === s.teamId).map((x) => x.memberId));
}

/** ログの未入力。overdueBusinessDays は締めの日の翌日から今日までの送る日の数（期限切れでなければ 0）。 */
export function logRecipients(memberId: number, overdueBusinessDays: number, members: readonly NotifyMember[]): number[] {
  if (overdueBusinessDays < LOG_ESCALATE_BUSINESS_DAYS) return [memberId];
  return uniq([memberId, directLead(members, memberId)]);
}

export function goalRecipients(stage: DueStage, memberId: number, members: readonly NotifyMember[]): number[] {
  if (stage.kind !== "overdue") return [memberId];
  return uniq([memberId, directLead(members, memberId)]);
}

/** 職制長（その職制にいる chief。主か兼務）。 */
export function shokuseiChiefs(members: readonly NotifyMember[], shokuseiId: number): number[] {
  return members.filter((m) => m.role === "chief" && m.shokuseiIds.includes(shokuseiId)).map((m) => m.id);
}

/** 頼まれた依頼は、受け手の職制の職制長・上長（返事をする人）へ。段にかかわらず同じ。 */
export function orderReceiverRecipients(receiverShokuseiId: number, members: readonly NotifyMember[]): number[] {
  return shokuseiLeaders(members, receiverShokuseiId);
}

/**
 * 頼んだ依頼は、依頼元でその依頼を持っている人へ：1 段目はプロジェクトの主、再依頼は親のオーダーの担当。
 * その人がいない・アーカイブ済みなら、依頼元の職制の職制長。
 */
export function orderRequesterRecipients(
  o: { requesterOwnerId: number | null; requesterShokuseiId: number },
  members: readonly NotifyMember[],
): number[] {
  const owner = o.requesterOwnerId === null ? undefined : members.find((m) => m.id === o.requesterOwnerId && !m.archived);
  return owner ? [owner.id] : uniq(shokuseiChiefs(members, o.requesterShokuseiId));
}

/** 返事待ちの提案は、提案先の職制の職制長・上長へ。 */
export function proposalDeciderRecipients(shokuseiId: number, members: readonly NotifyMember[]): number[] {
  return shokuseiLeaders(members, shokuseiId);
}

/**
 * 会社DB の担当は、段にかかわらず担当（sheet_tasks.assignee_member_id。名前がメンバーに一致した人）だけ。
 * 期限切れでも上の人には足さない（会社の表の責任者・上下は職制の仕組みと別なので、職制の主・上長を当てはめない）。作業に関わる人・責任者にも送らない。
 */
export function companyTaskRecipients(t: { assigneeMemberId: number | null }): number[] {
  return uniq([t.assigneeMemberId]);
}

/**
 * 会社DB から職制DB への反映を止めた知らせ（company_links）は管理者（members.is_admin）だけ。
 * 中身を確かめて「今すぐ読み込む」を押せるのが管理者なので。外部・アーカイブ済みは buildDigests が落とす。
 */
export function companyLinkRecipients(members: readonly NotifyMember[]): number[] {
  return uniq(members.filter((m) => m.isAdmin).map((m) => m.id));
}
