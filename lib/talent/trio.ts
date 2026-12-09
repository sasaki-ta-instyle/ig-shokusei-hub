/**
 * 三人組（上長 1 人 ＋ 上長が members.lead_member_id で、三人組に入っている（in_trio）人たち）。人数は 3 人に限らない（2 人でも 5 人でもよい）。純関数。
 * 上長がいても in_trio = false の人は三人組に入らない（上長ラインだけ。承認や見られる範囲は lead_member_id のまま）。
 * ある人の三人組：
 *   - 本人に部下がいれば、本人が長の組
 *   - 本人に上長がいて三人組に入っていれば、その上長の組（同じ上長の人たちと並ぶ）
 *   両方なら両方（本人が長の組を先に）。どちらも無ければ空。
 * 渡すのは在籍中のメンバーだけ。上長がアーカイブ済み（一覧に無い）の組は出さない。
 */
export type TrioMemberIn = { id: number; leadMemberId: number | null; inTrio: boolean };
export type TrioGroup = { leaderId: number; memberIds: number[] };

export function trioGroupsOf(memberId: number, members: readonly TrioMemberIn[]): TrioGroup[] {
  const ids = new Set(members.map((m) => m.id));
  const groupOf = (leaderId: number): TrioGroup | null => {
    if (!ids.has(leaderId)) return null;
    const memberIds = members.filter((m) => m.leadMemberId === leaderId && m.inTrio && m.id !== leaderId).map((m) => m.id);
    return memberIds.length > 0 ? { leaderId, memberIds } : null;
  };
  const self = members.find((m) => m.id === memberId);
  if (!self) return [];
  const out: TrioGroup[] = [];
  const own = groupOf(memberId);
  if (own) out.push(own);
  if (self.inTrio && self.leadMemberId !== null && self.leadMemberId !== memberId) {
    const upper = groupOf(self.leadMemberId);
    if (upper) out.push(upper);
  }
  return out;
}
