/**
 * タスクの期日（完了・中止でないもの。アーカイブしていないプロジェクトのもの）。
 * 期日の 7 日前・3 日前・当日に担当者へ、過ぎたら毎朝、担当者・プロジェクトの主・担当者の直属の上長へ（lib/notify/reminder.ts・recipients.ts）。
 * 非公開のプロジェクトは、宛先ごとに lib/authz の project.view を通った人にだけ送る（上長も同じ。見られなければ届かない）。
 * 担当者でない人（主・上長）への行には担当者の名前を添える。
 */
import { and, asc, eq, isNull, lt, ne, notInArray } from "drizzle-orm";
import type { ProjectStatus, TaskStatus } from "@/db/schema";
import type { ProjectRef } from "@/lib/authz";
import { fmtDate, isoDate, parseDate } from "@/lib/onoff/dates";
import { isTaskClosed, TASK_CLOSED_STATUSES } from "@/lib/status";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { loadProjectRefs } from "../project-refs";
import { taskRecipients } from "../recipients";
import { reminderHorizon, reminderStage, type NotifyDayFn } from "../reminder";
import { canSeeProject } from "../visibility";

export type DueTask = { id: number; title: string; status: TaskStatus; dueDate: Date; assigneeMemberId: number | null; projectId: number; projectName: string; projectOwnerId: number | null; projectStatus: ProjectStatus; projectArchived: boolean; ref: ProjectRef };

export function taskItems(tasks: readonly DueTask[], members: readonly NotifyMember[], today: Date, isDay: NotifyDayFn, projectUrl: (id: number) => string): DigestItem[] {
  const nameOf = new Map(members.map((m) => [m.id, m.name]));
  const out: DigestItem[] = [];
  for (const t of tasks) {
    if (isTaskClosed(t.status) || t.projectStatus === "archived" || t.projectArchived) continue;
    const stage = reminderStage(t.dueDate, today, isDay);
    if (!stage) continue;
    const visibleTo = canSeeProject(t.ref);
    const base = `${fmtDate(t.dueDate)}　タスク「${t.title}」（プロジェクト：${t.projectName}）`;
    const who = t.assigneeMemberId === null ? "担当：未定" : `担当：${nameOf.get(t.assigneeMemberId) ?? "—"}`;
    for (const id of taskRecipients(stage, t, members)) {
      out.push({
        recipientMemberId: id,
        key: `task:${t.id}`,
        line: id === t.assigneeMemberId ? base : `${base}　${who}`,
        url: projectUrl(t.projectId),
        stage,
        sortKey: `${isoDate(t.dueDate)}#${String(t.projectId).padStart(9, "0")}#${String(t.id).padStart(9, "0")}`,
        visibleTo,
      });
    }
  }
  return out;
}

export const tasksProvider: DigestProvider = {
  key: "tasks",
  title: "タスクの期日",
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
      .where(and(notInArray(T.status, [...TASK_CLOSED_STATUSES]), lt(T.dueDate, isoDate(reminderHorizon(ctx.today, ctx.isNotifyDay))), ne(P.status, "archived"), isNull(P.archivedAt)))
      .orderBy(asc(T.dueDate), asc(T.id));
    const refs = await loadProjectRefs(rows.map((r) => ({ id: r.projectId, shokuseiId: r.shokuseiId, isPrivate: r.isPrivate })));
    const tasks = rows.flatMap((r) => {
      const dueDate = parseDate(r.dueDate);
      const ref = refs.get(r.projectId);
      return dueDate && ref ? [{ id: r.id, title: r.title, status: r.status, dueDate, assigneeMemberId: r.assigneeMemberId, projectId: r.projectId, projectName: r.projectName, projectOwnerId: r.projectOwnerId, projectStatus: r.projectStatus, projectArchived: r.projectArchivedAt !== null, ref }] : [];
    });
    return taskItems(tasks, ctx.members, ctx.today, ctx.isNotifyDay, (id) => ctx.url(`/p/${id}`));
  },
};
