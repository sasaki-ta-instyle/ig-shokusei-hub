/**
 * 会社DB の画面とサイドバーが読むもの（読むだけ）。
 * 会社DB を出すのは、タスク表のスプレッドシート ID が入っていてアーカイブしていない会社だけ。
 */
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { companiesWithSheet } from "./sync";
import type { SyncCounts } from "./sync";
import { memberCompanyProjects, type MemberCompanyProject } from "./member-projects";

export { companiesWithSheet };

export async function loadCompanyDb(companyId: number) {
  const [company] = await db
    .select({ id: schema.companies.id, name: schema.companies.name, taskSheetId: schema.companies.taskSheetId })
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
    company: { id: company.id, name: company.name, taskSheetId: company.taskSheetId },
    sync: sync ? { ...sync, counts: sync.counts as Partial<SyncCounts> } : null,
    projects,
    tasks,
  };
}

/**
 * 人のページの「会社のプロジェクト」。会社DB を出す会社の写しから、その人が責任者か、担当・作業に関わる人になっている
 * プロジェクトを選ぶ（選び方は lib/sheets/member-projects.ts）。タスクは担当か関わる人がその人の行だけ読む。
 */
export async function loadMemberCompanyProjects(memberId: number, today: string): Promise<MemberCompanyProject[]> {
  const companies = await companiesWithSheet();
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
  return memberCompanyProjects(memberId, companies, projects, tasks, today);
}
