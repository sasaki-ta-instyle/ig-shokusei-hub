/**
 * プロジェクトの主（KGI を持つ人）は、基本はその職制の上長。
 * 上長 = 職制長・上長の役割の人か、だれかの上長（members.lead_member_id）になっている人。
 * 決まりではなく既定なので、ほかのメンバーを主にすることもできる（選択肢の後ろに並べる）。
 */
type MemberForOwner = { id: number; name: string; role: string; shokuseiIds: number[]; leadMemberId: number | null };

export function isLeadOf(m: MemberForOwner, all: readonly MemberForOwner[]): boolean {
  return m.role === "chief" || m.role === "lead" || all.some((x) => x.leadMemberId === m.id);
}

/** 職制の主の候補を 上長 → ほかのメンバー に分ける（どちらもその職制に所属する人だけ。並びは元の順）。 */
export function ownerCandidates<T extends MemberForOwner>(all: readonly T[], shokuseiId: number): { leads: T[]; others: T[] } {
  const inShokusei = all.filter((m) => m.shokuseiIds.includes(shokuseiId));
  return {
    leads: inShokusei.filter((m) => isLeadOf(m, all)),
    others: inShokusei.filter((m) => !isLeadOf(m, all)),
  };
}

/** 新規作成の主の既定：作る人が上長の候補ならその人、そうでなければ候補の先頭、候補がいなければ作る人。 */
export function defaultOwnerId(leads: readonly { id: number }[], actorId: number): number {
  if (leads.some((m) => m.id === actorId)) return actorId;
  return leads[0]?.id ?? actorId;
}
