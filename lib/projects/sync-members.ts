/**
 * プロジェクトのメンバー（project_members）を決まりの集合に入れ替える、ただ 1 つの場所（決まりは lib/projects/members.ts）。
 * 主の変更・タスクの作成／担当・状態・受け手の変更／削除・プロジェクトの職制の変更・会社DB の追いかけ（受けたとき・毎回）で呼ぶ。
 * 呼ぶ側のトランザクションの中で、今の行を読み直して決める（同時に変わっても、最後に呼んだ時点の決まりにそろう）。
 */
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { schema, type DbClient } from "@/db/client";
import { sheetProjectMemberIds } from "@/lib/sheets/link-plan";
import { derivedProjectMemberIds } from "./members";

type Tx = Parameters<Parameters<DbClient["transaction"]>[0]>[0];
type Q = DbClient | Tx;

/** 決まりの集合（読むだけ）。プロジェクトが無ければ null。 */
export async function loadDerivedProjectMembers(q: Q, projectId: number): Promise<number[] | null> {
  const P = schema.projects;
  const [p] = await q
    .select({
      ownerMemberId: P.ownerMemberId,
      shokuseiId: P.shokuseiId,
      companyId: P.companyId,
      sheetPjId: P.sheetPjId,
      sheetUnlinkedAt: P.sheetUnlinkedAt,
      archivedAt: P.archivedAt,
    })
    .from(P)
    .where(eq(P.id, projectId));
  if (!p) return null;
  const tasks = await q
    .select({
      assigneeMemberId: schema.tasks.assigneeMemberId,
      receiverShokuseiId: schema.tasks.receiverShokuseiId,
      parentTaskId: schema.tasks.parentTaskId,
      status: schema.tasks.status,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.projectId, projectId));
  let sheetMemberIds: number[] = [];
  if (p.sheetPjId !== null && p.companyId !== null && p.sheetUnlinkedAt === null && p.archivedAt === null) {
    const sheetTasks = await q
      .select({
        pjId: schema.sheetTasks.pjId,
        status: schema.sheetTasks.status,
        inArchiveTab: schema.sheetTasks.inArchiveTab,
        assigneeMemberId: schema.sheetTasks.assigneeMemberId,
        collaboratorMemberIds: schema.sheetTasks.collaboratorMemberIds,
      })
      .from(schema.sheetTasks)
      .where(and(eq(schema.sheetTasks.companyId, p.companyId), eq(schema.sheetTasks.pjId, p.sheetPjId)));
    const ids = [...new Set(sheetTasks.flatMap((t) => [t.assigneeMemberId, ...t.collaboratorMemberIds]).filter((x): x is number => x !== null))];
    const members =
      ids.length === 0
        ? []
        : await q
            .select({ id: schema.members.id, primaryShokuseiId: schema.members.primaryShokuseiId, isExternal: schema.members.isExternal, archivedAt: schema.members.archivedAt })
            .from(schema.members)
            .where(inArray(schema.members.id, ids));
    const memberOf = new Map(members.map((m) => [m.id, { id: m.id, primaryShokuseiId: m.primaryShokuseiId, eligible: !m.isExternal && m.archivedAt === null }] as const));
    sheetMemberIds = sheetProjectMemberIds({ pjId: p.sheetPjId, shokuseiId: p.shokuseiId }, sheetTasks, memberOf);
  }
  return derivedProjectMemberIds({ ownerMemberId: p.ownerMemberId, tasks, sheetMemberIds });
}

/** 入れ替える（決まりに無い行を消し、足りない行を足す）。 */
export async function syncProjectMembers(q: Q, projectId: number): Promise<void> {
  const ids = await loadDerivedProjectMembers(q, projectId);
  if (ids === null) return;
  const PM = schema.projectMembers;
  await q.delete(PM).where(ids.length === 0 ? eq(PM.projectId, projectId) : and(eq(PM.projectId, projectId), notInArray(PM.memberId, ids)));
  if (ids.length > 0) await q.insert(PM).values(ids.map((memberId) => ({ projectId, memberId }))).onConflictDoNothing();
}

/** 複数のプロジェクト（会社DB の追いかけのあと）。 */
export async function syncProjectMembersMany(q: Q, projectIds: Iterable<number>): Promise<void> {
  for (const id of new Set(projectIds)) await syncProjectMembers(q, id);
}

