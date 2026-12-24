/**
 * 三人組（r360_groups。360度評価はこの組で評価し合う）の読み書き（サーバ専用）。管理者が 管理 → 360度評価 で組む。
 * 組を変えたら、回答中の期があれば同じトランザクションでその期の割り当てをそろえる（syncOpenCycle）：
 * 中途入社の人を組に入れればその期の回答に加わり、組から外した人のまだ提出していない割り当ては消える（提出済みは残す）。
 */
import "server-only";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { activeEmployees } from "@/lib/members/scope";
import { db, schema } from "@/db/client";
import { diffAssignments, planAssignments, R360_GROUP_MAX, R360_GROUP_MIN, type R360GroupIn } from "./plan";
import { R360Error } from "./errors";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Q = typeof db | Tx;

export type R360GroupRow = { id: number; members: { id: number; name: string; archived: boolean }[] };

/** 組の一覧（作った順）。顔ぶれはメンバーの並び順。アーカイブ済みの人も印を付けて出す。 */
export async function listGroups(q: Q = db): Promise<R360GroupRow[]> {
  const groups = await q.select({ id: schema.r360Groups.id }).from(schema.r360Groups).orderBy(asc(schema.r360Groups.id));
  const rows = await q
    .select({
      groupId: schema.r360GroupMembers.groupId,
      id: schema.members.id,
      name: schema.members.name,
      archivedAt: schema.members.archivedAt,
    })
    .from(schema.r360GroupMembers)
    .innerJoin(schema.members, eq(schema.members.id, schema.r360GroupMembers.memberId))
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
  return groups.map((g) => ({
    id: g.id,
    members: rows.filter((r) => r.groupId === g.id).map((r) => ({ id: r.id, name: r.name, archived: r.archivedAt !== null })),
  }));
}

/** 割り当てを作るときの組：在籍中の人だけに絞る。 */
export async function activeGroups(q: Q = db): Promise<R360GroupIn[]> {
  const rows = await q
    .select({ groupId: schema.r360GroupMembers.groupId, memberId: schema.r360GroupMembers.memberId })
    .from(schema.r360GroupMembers)
    .innerJoin(schema.members, eq(schema.members.id, schema.r360GroupMembers.memberId))
    .where(isNull(schema.members.archivedAt));
  const byGroup = new Map<number, number[]>();
  for (const r of rows) byGroup.set(r.groupId, [...(byGroup.get(r.groupId) ?? []), r.memberId]);
  return [...byGroup.values()];
}

export type SyncResult = { cycleName: string; added: number; removed: number } | null;

/**
 * 回答中の期の割り当てを今の組にそろえる。回答中の期が無ければ何もしない（null）。
 * 期の行を FOR UPDATE で押さえ、締めと同時に来ても締めた後の期は触らない。
 */
export async function syncOpenCycle(tx: Tx): Promise<SyncResult> {
  const [c] = await tx.select().from(schema.r360Cycles).where(eq(schema.r360Cycles.status, "open")).for("update").limit(1);
  if (!c) return null;
  const planned = planAssignments(await activeGroups(tx));
  const current = await tx
    .select({
      id: schema.r360Assignments.id,
      raterId: schema.r360Assignments.raterId,
      rateeId: schema.r360Assignments.rateeId,
      submittedAt: schema.r360Assignments.submittedAt,
    })
    .from(schema.r360Assignments)
    .where(eq(schema.r360Assignments.cycleId, c.id));
  const { add, removeIds } = diffAssignments(
    current.map((a) => ({ id: a.id, raterId: a.raterId, rateeId: a.rateeId, submitted: a.submittedAt !== null })),
    planned,
  );
  if (removeIds.length > 0) {
    await tx
      .delete(schema.r360Assignments)
      .where(and(inArray(schema.r360Assignments.id, removeIds), isNull(schema.r360Assignments.submittedAt)));
  }
  if (add.length > 0) {
    const people = [...new Set(add.flatMap((a) => [a.raterId, a.rateeId]))];
    await tx
      .insert(schema.r360CyclePeople)
      .values(people.map((memberId) => ({ cycleId: c.id, memberId })))
      .onConflictDoNothing();
    await tx.insert(schema.r360Assignments).values(add.map((a) => ({ cycleId: c.id, raterId: a.raterId, rateeId: a.rateeId, kind: a.kind })));
  }
  return { cycleName: c.name, added: add.length, removed: removeIds.length };
}

/** 顔ぶれの検証：人数・重複・在籍中か・ほかの組に入っていないか。 */
async function checkMembers(tx: Tx, memberIds: number[], groupId: number | null): Promise<void> {
  if (new Set(memberIds).size !== memberIds.length) throw new R360Error("同じ人が 2 回選ばれています");
  if (memberIds.length < R360_GROUP_MIN || memberIds.length > R360_GROUP_MAX) {
    throw new R360Error(`組は ${R360_GROUP_MIN}〜${R360_GROUP_MAX} 人で組んでください（基本は 3 人）`);
  }
  const found = await tx
    .select({ id: schema.members.id, name: schema.members.name, archivedAt: schema.members.archivedAt, isExternal: schema.members.isExternal })
    .from(schema.members)
    .where(inArray(schema.members.id, memberIds));
  if (found.length !== memberIds.length || found.some((m) => m.archivedAt !== null || m.isExternal)) throw new R360Error("在籍中のメンバーだけを選べます");
  const taken = await tx
    .select({ memberId: schema.r360GroupMembers.memberId, groupId: schema.r360GroupMembers.groupId })
    .from(schema.r360GroupMembers)
    .where(inArray(schema.r360GroupMembers.memberId, memberIds));
  const elsewhere = taken.filter((t) => t.groupId !== groupId);
  if (elsewhere.length > 0) {
    const names = found.filter((m) => elsewhere.some((e) => e.memberId === m.id)).map((m) => m.name);
    throw new R360Error(`${names.join("・")} はほかの組に入っています。先にそちらの組から外してください`);
  }
}

/** 組を作る（groupId = null）か、顔ぶれを入れ替える。回答中の期があればその割り当てもそろえる。 */
export async function saveGroup(groupId: number | null, memberIds: number[]): Promise<SyncResult> {
  return db.transaction(async (tx) => {
    let id = groupId;
    if (id === null) {
      await checkMembers(tx, memberIds, null);
      const [g] = await tx.insert(schema.r360Groups).values({}).returning({ id: schema.r360Groups.id });
      id = g.id;
    } else {
      const [g] = await tx.select({ id: schema.r360Groups.id }).from(schema.r360Groups).where(eq(schema.r360Groups.id, id)).for("update").limit(1);
      if (!g) throw new R360Error("組が見つかりません");
      await checkMembers(tx, memberIds, id);
      await tx.delete(schema.r360GroupMembers).where(eq(schema.r360GroupMembers.groupId, id));
    }
    await tx.insert(schema.r360GroupMembers).values(memberIds.map((memberId) => ({ groupId: id, memberId })));
    return syncOpenCycle(tx);
  });
}

/** 組を消す。回答中の期があれば、この組の人のまだ提出していない割り当ては消える。 */
export async function deleteGroup(groupId: number): Promise<SyncResult> {
  return db.transaction(async (tx) => {
    const res = await tx.delete(schema.r360Groups).where(eq(schema.r360Groups.id, groupId)).returning({ id: schema.r360Groups.id });
    if (res.length === 0) throw new R360Error("組が見つかりません");
    return syncOpenCycle(tx);
  });
}

/** 組に選べる人（在籍中のメンバー、並び順）。 */
export async function groupCandidates(): Promise<{ id: number; name: string }[]> {
  return db
    .select({ id: schema.members.id, name: schema.members.name })
    .from(schema.members)
    .where(activeEmployees())
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
}

/** その人と同じ三人組の在籍中の人（本人を除く、並び順）。組に入っていなければ null。人のページの「三人組」用。 */
export async function groupPeersOf(memberId: number): Promise<{ id: number; name: string }[] | null> {
  const [mine] = await db
    .select({ groupId: schema.r360GroupMembers.groupId })
    .from(schema.r360GroupMembers)
    .where(eq(schema.r360GroupMembers.memberId, memberId))
    .limit(1);
  if (!mine) return null;
  return db
    .select({ id: schema.members.id, name: schema.members.name })
    .from(schema.r360GroupMembers)
    .innerJoin(schema.members, eq(schema.members.id, schema.r360GroupMembers.memberId))
    .where(and(eq(schema.r360GroupMembers.groupId, mine.groupId), isNull(schema.members.archivedAt), ne(schema.members.id, memberId)))
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
}
