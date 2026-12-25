/**
 * 会社DB の画面とサイドバーが読むもの（読むだけ）。
 * 会社DB を出すのは、タスク表のスプレッドシート ID が入っていてアーカイブしていない会社だけ。
 */
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { companiesWithSheet } from "./sync";
import type { SyncCounts } from "./sync";
import { memberCompanyProjects, type MemberCompanyProject } from "./member-projects";
import { CLOSED_STATUSES } from "./view";
import { visibleCompanyDbs } from "./access";
import type { Actor } from "@/lib/authz";

export { companiesWithSheet };

/** 会社DB の中身。見てよいかは呼ぶ側で company.view（company を companyDbRef に渡す）を通す。 */
export async function loadCompanyDb(companyId: number) {
  const [company] = await db
    .select({
      id: schema.companies.id,
      name: schema.companies.name,
      taskSheetId: schema.companies.taskSheetId,
      dbViewerShokuseiIds: schema.companies.dbViewerShokuseiIds,
    })
    .from(schema.companies)
    .where(and(eq(schema.companies.id, companyId), isNull(schema.companies.archivedAt), isNotNull(schema.companies.taskSheetId)));
  if (!company || !company.taskSheetId) return null;
  const [syncRows, projects, tasks] = await Promise.all([
    db.select().from(schema.companySheetSyncs).where(eq(schema.companySheetSyncs.companyId, companyId)),
    db.select().from(schema.sheetProjects).where(eq(schema.sheetProjects.companyId, companyId)).orderBy(asc(schema.sheetProjects.sortOrder)),
    db.select().from(schema.sheetTasks).where(eq(schema.sheetTasks.companyId, companyId)).orderBy(asc(schema.sheetTasks.sortOrder)),
  ]);
  const sync = syncRows[0] ?? null;
  return {
    company: { id: company.id, name: company.name, taskSheetId: company.taskSheetId, dbViewerShokuseiIds: company.dbViewerShokuseiIds },
    sync: sync ? { ...sync, counts: sync.counts as Partial<SyncCounts> } : null,
    projects,
    tasks,
  };
}

/**
 * 人のページの「会社のプロジェクト」。会社DB を出す会社の写しから、その人が責任者か、担当・作業に関わる人になっている
 * プロジェクトを選ぶ（選び方は lib/sheets/member-projects.ts）。タスクは担当か関わる人がその人の行だけ読む。
 */
export async function loadMemberCompanyProjects(
  viewer: Actor,
  memberId: number,
  today: string,
): Promise<(MemberCompanyProject & { linkedProjectId: number | null })[]> {
  // 見ている人（viewer）が見てよい会社DB だけ
  const companies = visibleCompanyDbs(viewer, await companiesWithSheet());
  if (companies.length === 0) return [];
  const ids = companies.map((c) => c.id);
  const [projects, tasks] = await Promise.all([
    db
      .select({
        companyId: schema.sheetProjects.companyId,
        pjId: schema.sheetProjects.pjId,
        name: schema.sheetProjects.name,
        status: schema.sheetProjects.status,
        ownerMemberId: schema.sheetProjects.ownerMemberId,
        sortOrder: schema.sheetProjects.sortOrder,
      })
      .from(schema.sheetProjects)
      .where(inArray(schema.sheetProjects.companyId, ids)),
    db
      .select({
        companyId: schema.sheetTasks.companyId,
        pjId: schema.sheetTasks.pjId,
        status: schema.sheetTasks.status,
        inArchiveTab: schema.sheetTasks.inArchiveTab,
        dueDate: schema.sheetTasks.dueDate,
        assigneeMemberId: schema.sheetTasks.assigneeMemberId,
        collaboratorMemberIds: schema.sheetTasks.collaboratorMemberIds,
      })
      .from(schema.sheetTasks)
      .where(
        and(
          inArray(schema.sheetTasks.companyId, ids),
          or(eq(schema.sheetTasks.assigneeMemberId, memberId), sql`${memberId} = any(${schema.sheetTasks.collaboratorMemberIds})`),
        ),
      ),
  ]);
  // 職制DB で受けた PJ は仮想プロジェクトへのリンクにする（会社DB とハブに同じ中身を並べない）
  const links = await loadActiveLinks(ids);
  return memberCompanyProjects(memberId, companies, projects, tasks, today).map((r) => ({
    ...r,
    linkedProjectId: r.pjId === null ? null : (links.get(linkKey(r.companyId, r.pjId))?.projectId ?? null),
  }));
}

/** 会社DB の PJ ID → つながっている仮想プロジェクト（spec §11「職制DB とつなぐ」）。会社ごと。 */
export async function loadActiveLinks(companyIds: readonly number[]): Promise<Map<string, { projectId: number; shokuseiId: number }>> {
  if (companyIds.length === 0) return new Map();
  const rows = await db
    .select({ id: schema.projects.id, companyId: schema.projects.companyId, pjId: schema.projects.sheetPjId, shokuseiId: schema.projects.shokuseiId })
    .from(schema.projects)
    .where(
      and(
        inArray(schema.projects.companyId, [...companyIds]),
        isNotNull(schema.projects.sheetPjId),
        isNull(schema.projects.sheetUnlinkedAt),
        isNull(schema.projects.archivedAt),
      ),
    );
  return new Map(rows.map((r) => [linkKey(r.companyId!, r.pjId!), { projectId: r.id, shokuseiId: r.shokuseiId }] as const));
}

/** loadActiveLinks の鍵。 */
export const linkKey = (companyId: number, pjId: string) => `${companyId}\u0000${pjId}`;

/** 職制DB の一覧に出す「会社DB から（まだ受けていない）」：その職制が一致した、まだ受けていない会社DB のプロジェクト。 */
export async function loadSheetDrafts(viewer: Actor, shokuseiId: number) {
  // 見ている人（viewer）が見てよい会社DB だけ
  const companies = visibleCompanyDbs(viewer, await companiesWithSheet());
  if (companies.length === 0) return [];
  const ids = companies.map((c) => c.id);
  const [rows, links] = await Promise.all([
    db
      .select({
        companyId: schema.sheetProjects.companyId,
        pjId: schema.sheetProjects.pjId,
        name: schema.sheetProjects.name,
        division: schema.sheetProjects.division,
        status: schema.sheetProjects.status,
        sortOrder: schema.sheetProjects.sortOrder,
      })
      .from(schema.sheetProjects)
      .where(and(inArray(schema.sheetProjects.companyId, ids), eq(schema.sheetProjects.shokuseiId, shokuseiId))),
    loadActiveLinks(ids),
  ]);
  const order = new Map(companies.map((c, i) => [c.id, i] as const));
  const nameOf = new Map(companies.map((c) => [c.id, c.name] as const));
  return rows
    // 会社DB で完了・停止のプロジェクトは出さない（会社DB の画面からは受けられる）
    .filter((r) => !links.has(linkKey(r.companyId, r.pjId)) && !(r.status !== null && CLOSED_STATUSES.has(r.status)))
    .sort((a, b) => order.get(a.companyId)! - order.get(b.companyId)! || a.sortOrder - b.sortOrder)
    .map((r) => ({ ...r, companyName: nameOf.get(r.companyId)! }));
}

/** 仮想プロジェクトのページの「会社DB のタスク」：その PJ ID のタスク（読むだけ）。 */
export async function loadSheetTasksOfProject(companyId: number, pjId: string) {
  return db
    .select()
    .from(schema.sheetTasks)
    .where(and(eq(schema.sheetTasks.companyId, companyId), eq(schema.sheetTasks.pjId, pjId)))
    .orderBy(asc(schema.sheetTasks.sortOrder));
}
