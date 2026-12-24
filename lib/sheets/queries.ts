/**
 * 会社DB の画面とサイドバーが読むもの（読むだけ）。
 * 会社DB を出すのは、タスク表のスプレッドシート ID が入っていてアーカイブしていない会社だけ。
 */
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { SyncCounts } from "./sync";

export { companiesWithSheet } from "./sync";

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
