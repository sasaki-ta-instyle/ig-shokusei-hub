/**
 * authz の MemberRef（ログ承認・台帳の「誰の分か」）を DB から作る。段階 3 の画面・Action 共通。
 */
import "server-only";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { MemberRef } from "@/lib/authz";

export type MemberWithRef = { id: number; name: string; archived: boolean; ref: MemberRef };

/** ids を省くと全メンバー。 */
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
  const rows = ids ? await base.where(inArray(schema.members.id, [...ids])) : await base;
  const extra = await db
    .select()
    .from(schema.memberShokusei)
    .where(inArray(schema.memberShokusei.memberId, rows.map((r) => r.id).concat(-1)));
  return rows
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((r) => {
      const s = new Set(extra.filter((e) => e.memberId === r.id).map((e) => e.shokuseiId));
      if (r.primaryShokuseiId !== null) s.add(r.primaryShokuseiId);
      return {
        id: r.id,
        name: r.name,
        archived: r.archivedAt !== null,
        ref: { memberId: r.id, shokuseiIds: [...s], leadMemberId: r.leadMemberId, role: r.role },
      };
    });
}
