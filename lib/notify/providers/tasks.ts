/**
 * 期日を過ぎたタスク（期日 < 今日。完了・中止でないもの。アーカイブしていないプロジェクトのもの）。
 * 宛先はタスクの担当者と、そのプロジェクトの主。非公開のプロジェクトは、宛先ごとに lib/authz の project.view を通った人にだけ送る。
 */
import { and, asc, eq, isNull, lt, ne, notInArray } from "drizzle-orm";
import type { ProjectStatus, TaskStatus } from "@/db/schema";
import type { ProjectRef } from "@/lib/authz";
import { fmtDate, isoDate, parseDate } from "@/lib/onoff/dates";
import { isTaskClosed, TASK_CLOSED_STATUSES } from "@/lib/status";
import type { DigestItem, DigestProvider } from "../digest";
import { loadProjectRefs } from "../project-refs";
import { canSeeProject } from "../visibility";

export type OverdueTask = { id: number; title: string; status: TaskStatus; dueDate: Date; assigneeMemberId: number | null; projectId: number; projectName: string; projectOwnerId: number | null; projectStatus: ProjectStatus; projectArchived: boolean; ref: ProjectRef };

export function taskItems(tasks: readonly OverdueTask[], today: Date, projectUrl: (id: number) => string): DigestItem[] {
  const out: DigestItem[] = [];
  for (const t of tasks) {
    if (isTaskClosed(t.status) || t.projectStatus === "archived" || t.projectArchived || !(t.dueDate < today)) continue;
    const to = new Set<number>();
    if (t.assigneeMemberId !== null) to.add(t.assigneeMemberId);
    if (t.projectOwnerId !== null) to.add(t.projectOwnerId);
    const visibleTo = canSeeProject(t.ref);
    for (const id of to) {
      out.push({
        recipientMemberId: id,
        key: `task:${t.id}`,
        line: `${fmtDate(t.dueDate)}　${t.title}（${t.projectName}）`,
        url: projectUrl(t.projectId),
        overdue: true,
        sortKey: `${isoDate(t.dueDate)}#${String(t.projectId).padStart(9, "0")}#${String(t.id).padStart(9, "0")}`,
        visibleTo,
      });
    }
  }
  return out;
}

export const tasksProvider: DigestProvider = {
  key: "tasks",
  title: "期日を過ぎたタスク",
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const T = schema.tasks;
    const P = schema.projects;
    const rows = await db
      .select({
        id: T.id,
        title: T.title,
        status: T.status,
        projectStatus: P.status,
        projectArchivedAt: P.archivedAt,
        dueDate: T.dueDate,
        assigneeMemberId: T.assigneeMemberId,
        projectId: P.id,
        projectName: P.name,
        projectOwnerId: P.ownerMemberId,
        shokuseiId: P.shokuseiId,
        isPrivate: P.isPrivate,
      })
      .from(T)
      .innerJoin(P, eq(P.id, T.projectId))
      .where(and(notInArray(T.status, [...TASK_CLOSED_STATUSES]), lt(T.dueDate, isoDate(ctx.today)), ne(P.status, "archived"), isNull(P.archivedAt)))
      .orderBy(asc(T.dueDate), asc(T.id));
    const refs = await loadProjectRefs(rows.map((r) => ({ id: r.projectId, shokuseiId: r.shokuseiId, isPrivate: r.isPrivate })));
    const tasks = rows.flatMap((r) => {
      const dueDate = parseDate(r.dueDate);
      const ref = refs.get(r.projectId);
      return dueDate && ref ? [{ id: r.id, title: r.title, status: r.status, dueDate, assigneeMemberId: r.assigneeMemberId, projectId: r.projectId, projectName: r.projectName, projectOwnerId: r.projectOwnerId, projectStatus: r.projectStatus, projectArchived: r.projectArchivedAt !== null, ref }] : [];
    });
    return taskItems(tasks, ctx.today, (id) => ctx.url(`/p/${id}`));
  },
};
