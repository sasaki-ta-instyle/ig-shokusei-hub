/**
 * 社員と職制ハブのメンバーのひも付け（社員の追加・編集の「職制ハブのメンバー」）。server only。
 * 選べるのは、アーカイブしていない・まだ誰ともひも付いていないメンバーと、その社員の今のメンバー。判定は lib/onoff/people.ts の memberLinkError。
 * 在籍中のメンバーにひも付いた社員は、ひも付けを外せない・変えられない（lib/onoff/person-owner.ts の linkReleaseError）。
 */
import "server-only";
import { and, asc, eq, isNull, notExists, or, sql } from "drizzle-orm";
import { schema } from "@/db/client";
import { memberLinkError } from "@/lib/onoff/people";
import { linkReleaseError } from "@/lib/onoff/person-owner";
import type { OnoffActor, Q } from "@/lib/onoff/store";
import { writeAudit } from "@/lib/onoff/store";
import * as v from "@/lib/validate";

const M = schema.members;
const P = schema.hrPeople;

export type LinkableMember = { id: number; name: string; email: string | null; archived: boolean };

/** フォームの選択肢。currentMemberId はその社員の今のメンバー（アーカイブ済みでも出す）。 */
export async function loadLinkableMembers(q: Q, currentMemberId: number | null): Promise<LinkableMember[]> {
  const rows = await q
    .select({ id: M.id, name: M.name, email: M.email, archivedAt: M.archivedAt })
    .from(M)
    .where(
      or(
        currentMemberId === null ? undefined : eq(M.id, currentMemberId),
        and(isNull(M.archivedAt), notExists(q.select({ x: sql`1` }).from(P).where(eq(P.memberId, M.id)))),
      ),
    )
    .orderBy(asc(M.sortOrder), asc(M.id));
  return rows.map((m) => ({ id: m.id, name: m.name, email: m.email, archived: m.archivedAt !== null }));
}

/** フォームの memberId を読み、ひも付けてよいかを確かめる（だめなら ValidationError）。空 = ひも付けない。 */
export async function readMemberLink(q: Q, fd: FormData, personId: number | null, current: number | null): Promise<number | null> {
  const next = v.optionalInt(fd, "memberId", "職制ハブのメンバー", { min: 1, max: 2_147_483_647 });
  if (next === current) return next;
  // 在籍中のメンバーからは外せない・付け替えられない（メンバーには社員がいつも 1 人ひも付く）
  if (current !== null) {
    const [cur] = await q.select({ name: M.name, archivedAt: M.archivedAt }).from(M).where(eq(M.id, current)).for("update");
    const release = linkReleaseError(cur ? { name: cur.name, archived: cur.archivedAt !== null } : null, next, current);
    if (release) throw new v.ValidationError(release);
  }
  if (next === null) return next;
  const [m] = await q.select({ name: M.name, archivedAt: M.archivedAt }).from(M).where(eq(M.id, next)).for("update");
  const [linked] = await q.select({ id: P.id, name: P.name }).from(P).where(eq(P.memberId, next));
  const err = memberLinkError(next, current, m ? { name: m.name, archived: m.archivedAt !== null } : null, linked ?? null, personId);
  if (err) throw new v.ValidationError(err);
  return next;
}

/** ひも付けが変わったら変更履歴に残す。 */
export async function auditMemberLink(q: Q, actor: OnoffActor, person: { id: number; name: string }, before: number | null, after: number | null): Promise<void> {
  if (before === after) return;
  const name = async (id: number | null) => (id === null ? null : ((await q.select({ name: M.name }).from(M).where(eq(M.id, id)))[0]?.name ?? `id ${id}`));
  const [b, a] = [await name(before), await name(after)];
  await writeAudit(q, actor, {
    entity: "person",
    entityId: person.id,
    personId: person.id,
    action: a ? "ひも付け" : "ひも付けを外す",
    summary: a ? `${person.name} を職制ハブのメンバー（${a}）とひも付け${b ? `（前は ${b}）` : ""}` : `${person.name} と職制ハブのメンバー（${b}）のひも付けを外す`,
  });
}

/** member_id の一意制約に当たったとき（同時に別の画面で付けたなど）の言い換え。 */
export function isMemberLinkConflict(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = e.code ?? e.cause?.code;
  const constraint = e.constraint ?? e.cause?.constraint ?? "";
  return code === "23505" && constraint.includes("member_id");
}
