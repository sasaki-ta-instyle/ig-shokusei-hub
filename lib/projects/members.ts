/**
 * プロジェクトのメンバーの決まり（純関数。spec §1「プロジェクト」・§2 project_members）。
 * メンバーは手で足し外しせず、いつも次の集合で決まる（project_members はこの集合を写した表。入れ替えは lib/projects/sync-members.ts）：
 * - 主（owner_member_id）
 * - 自職制のタスクの担当：受け手のいない（receiver_shokusei_id が空）・再依頼でない・中止でないタスクの担当。
 *   完了・差し戻し・レビュー中も数える（完了したタスクの担当も最後までプロジェクトを見守るので残す）。
 *   オーダーの担当は受け手の職制の人なので入らない（オーダーは受け手の職制の仕事として見える）
 * - 会社DB から受けた仮想プロジェクトでは、その PJ ID の会社DB のタスク（停止を除く。完了は含める）の担当・関わる人のうち、
 *   主な職制が仮想プロジェクトと同じ社員（lib/sheets/link-plan.ts の sheetProjectMemberIds。外部の人・退職者は入らない）
 * 外部の人は、自職制のタスクの担当にできる人（見てよい職制DB にこの職制がある人。担当を付けるときに確かめる）だけが担当として入る。
 */
export type MemberRuleTask = {
  assigneeMemberId: number | null;
  receiverShokuseiId: number | null;
  parentTaskId: number | null;
  status: string;
};

export function derivedProjectMemberIds(input: {
  ownerMemberId: number | null;
  tasks: readonly MemberRuleTask[];
  /** 会社DB の担当・関わる人から入る人（仮想プロジェクトでつながっている間だけ）。 */
  sheetMemberIds?: readonly number[];
}): number[] {
  const out = new Set<number>();
  if (input.ownerMemberId !== null) out.add(input.ownerMemberId);
  for (const t of input.tasks) {
    if (t.assigneeMemberId === null || t.receiverShokuseiId !== null || t.parentTaskId !== null || t.status === "canceled") continue;
    out.add(t.assigneeMemberId);
  }
  for (const id of input.sheetMemberIds ?? []) out.add(id);
  return [...out].sort((a, b) => a - b);
}
