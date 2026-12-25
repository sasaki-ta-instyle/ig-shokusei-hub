/**
 * authz の MemberRef（ログ承認・台帳の「誰の分か」）を DB から作る。段階 3 の画面・Action 共通。
 */
import "server-only";
import { and, inArray } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { MemberRef } from "@/lib/authz";
import { employeesOnly } from "@/lib/members/scope";

export type MemberWithRef = { id: number; name: string; archived: boolean; primaryShokuseiId: number | null; ref: MemberRef };

/** ids を省くと全メンバー。社員だけ（外部の人は台帳・目標シート・組織図・人のページの対象にしないので返さない）。 */
export async function loadMemberRefs(ids?: readonly number[]): Promise<MemberWithRef[]> {
  if (ids && ids.length === 0) return [];
  const base = db
    .select({
      id: schema.members.id,
      name: schema.members.name,
      primaryShokuseiId: schema.members.primaryShokuseiId,
      leadMemberId: schema.members.leadMemberId,
      role: schema.members.role,
      archivedAt: schema.members.archivedAt,
      sortOrder: schema.members.sortOrder,
    })
    .from(schema.members);
  const rows = ids ? await base.where(and(employeesOnly(), inArray(schema.members.id, [...ids]))) : await base.where(employeesOnly());
  const extra = await db
    .select()
    .from(schema.memberShokusei)
    .where(inArray(schema.memberShokusei.memberId, rows.map((r) => r.id).concat(-1)));
  // 上長ラインをたどるため、全メンバーの上長を引く（人数は数十人）
  const leads = new Map(
    (await db.select({ id: schema.members.id, lead: schema.members.leadMemberId }).from(schema.members)).map((m) => [m.id, m.lead]),
  );
  const upperOf = (id: number): number[] => {
    const out: number[] = [];
    let cur = leads.get(id) ?? null;
    while (cur !== null && cur !== id && !out.includes(cur)) {
      out.push(cur);
      cur = leads.get(cur) ?? null;
    }
    return out;
  };
  return rows
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((r) => {
      const s = new Set(extra.filter((e) => e.memberId === r.id).map((e) => e.shokuseiId));
      if (r.primaryShokuseiId !== null) s.add(r.primaryShokuseiId);
      return {
        id: r.id,
        name: r.name,
        archived: r.archivedAt !== null,
        primaryShokuseiId: r.primaryShokuseiId,
        ref: { memberId: r.id, shokuseiIds: [...s], leadMemberId: r.leadMemberId, role: r.role, upperLeadIds: upperOf(r.id) },
      };
    });
}
