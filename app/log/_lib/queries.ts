/**
 * ログ画面・ダッシュボード用の読み出し（段階 3）。金額・時間の計算はしない（lib/pl）。
 * 権限の判定は lib/authz の can() に任せ、ここでは候補を集めて絞るだけ。
 */
import { loadTaskRefs } from "@/app/p/_lib/data";
import "server-only";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { can, type Actor } from "@/lib/authz";
import { loadMemberRefs } from "./member-ref";

export type VisibleProject = {
  id: number;
  name: string;
  icon: string | null;
  companyId: number | null;
  shokuseiId: number;
  status: (typeof schema.projectStatusEnum.enumValues)[number];
  memberIds: number[];
  /** 会社DB とつながっている仮想プロジェクトなら PJ ID（ログで会社DB のタスクを選べる）。 */
  sheetPjId: string | null;
};

/** アーカイブしていない、actor が見られるプロジェクト。 */
export async function getVisibleProjects(actor: Actor): Promise<VisibleProject[]> {
  const [rows, pm] = await Promise.all([
    db
      .select({
        id: schema.projects.id,
        name: schema.projects.name,
        icon: schema.projects.icon,
        companyId: schema.projects.companyId,
        shokuseiId: schema.projects.shokuseiId,
        isPrivate: schema.projects.isPrivate,
        status: schema.projects.status,
        sheetPjId: schema.projects.sheetPjId,
        sheetUnlinkedAt: schema.projects.sheetUnlinkedAt,
      })
      .from(schema.projects)
      .where(and(isNull(schema.projects.archivedAt), ne(schema.projects.status, "archived")))
      .orderBy(asc(schema.projects.sortOrder), asc(schema.projects.id)),
    db.select().from(schema.projectMembers),
  ]);
  const { assignees, receivers } = await loadTaskRefs(rows.map((p) => p.id));
  return rows
    .map((p) => ({
      ...p,
      memberIds: pm.filter((m) => m.projectId === p.id).map((m) => m.memberId),
      taskAssigneeIds: assignees.get(p.id) ?? [],
      orderReceiverShokuseiIds: (receivers.get(p.id) ?? []).filter((sid) => sid !== p.shokuseiId),
    }))
    .filter((p) => can(actor, "project.view", p))
    .map((p) => ({
      id: p.id,
      name: p.name,
      icon: p.icon,
      companyId: p.companyId,
      shokuseiId: p.shokuseiId,
      status: p.status,
      memberIds: p.memberIds,
      sheetPjId: p.sheetUnlinkedAt === null ? p.sheetPjId : null,
    }));
}

export type PendingLog = {
  id: number;
  weekStart: string;
  memberId: number;
  memberName: string;
  shokuseiId: number;
  companyId: number | null;
  projectId: number | null;
  taskId: number | null;
  hours: number;
  description: string;
  deliverableUrl: string | null;
  noDeliverableReason: string | null;
  resultNote: string | null;
};

/** actor が承認できる、未承認のログ（自分の行は除く）。 */
export async function getPendingForApprover(actor: Actor): Promise<PendingLog[]> {
  const rows = await db
    .select({
      id: schema.workLogs.id,
      weekStart: schema.workLogs.weekStart,
      memberId: schema.workLogs.memberId,
      shokuseiId: schema.workLogs.shokuseiId,
      companyId: schema.workLogs.companyId,
      projectId: schema.workLogs.projectId,
      taskId: schema.workLogs.taskId,
      hours: schema.workLogs.hours,
      description: schema.workLogs.description,
      deliverableUrl: schema.workLogs.deliverableUrl,
      noDeliverableReason: schema.workLogs.noDeliverableReason,
      resultNote: schema.workLogs.resultNote,
    })
    .from(schema.workLogs)
    .where(and(isNull(schema.workLogs.approvedAt), ne(schema.workLogs.memberId, actor.id)))
    .orderBy(asc(schema.workLogs.weekStart), asc(schema.workLogs.memberId), asc(schema.workLogs.id));
  if (rows.length === 0) return [];
  const members = new Map((await loadMemberRefs([...new Set(rows.map((r) => r.memberId))])).map((m) => [m.id, m]));
  return rows
    .filter((r) => {
      const m = members.get(r.memberId);
      return m !== undefined && can(actor, "log.approve", { logShokuseiId: r.shokuseiId, author: m.ref, authorPrimaryShokuseiId: m.primaryShokuseiId });
    })
    .map((r) => ({ ...r, hours: Number(r.hours), memberName: members.get(r.memberId)!.name }));
}

/** 名前の引き当て（会社・仕事・タスク・職制）。 */
export async function loadNames(ids: { projectIds: number[]; taskIds: number[] }) {
  const [companies, shokusei, projects, tasks] = await Promise.all([
    db.select({ id: schema.companies.id, name: schema.companies.name }).from(schema.companies),
    db.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei),
    ids.projectIds.length > 0
      ? db.select({ id: schema.projects.id, name: schema.projects.name }).from(schema.projects).where(inArray(schema.projects.id, ids.projectIds))
      : Promise.resolve([]),
    ids.taskIds.length > 0
      ? db.select({ id: schema.tasks.id, name: schema.tasks.title }).from(schema.tasks).where(inArray(schema.tasks.id, ids.taskIds))
      : Promise.resolve([]),
  ]);
  const map = (rows: { id: number; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  return { company: map(companies), shokusei: map(shokusei), project: map(projects), task: map(tasks) };
}

/** 本人のその週のログ。 */
export async function getMyWeekLogs(memberId: number, weekStart: string) {
  const rows = await db
    .select()
    .from(schema.workLogs)
    .where(and(eq(schema.workLogs.memberId, memberId), eq(schema.workLogs.weekStart, weekStart)))
    .orderBy(asc(schema.workLogs.id));
  return rows.map((r) => ({ ...r, hours: Number(r.hours), overtimeHours: Number(r.overtimeHours) }));
}

/** 仮想プロジェクトのログで選べる会社DB のタスク（その PJ ID のタスク。閉じたものも、過去の週に付けるため出す）。 */
export async function getSheetTaskOptions(projects: readonly { id: number; companyId: number | null; sheetPjId: string | null }[]) {
  const linked = projects.filter((p): p is { id: number; companyId: number; sheetPjId: string } => p.companyId !== null && p.sheetPjId !== null);
  if (linked.length === 0) return [];
  const rows = await db
    .select({ companyId: schema.sheetTasks.companyId, pjId: schema.sheetTasks.pjId, taskNo: schema.sheetTasks.taskNo, title: schema.sheetTasks.title })
    .from(schema.sheetTasks)
    .where(inArray(schema.sheetTasks.companyId, [...new Set(linked.map((p) => p.companyId))]))
    .orderBy(asc(schema.sheetTasks.sortOrder));
  const out: { projectId: number; taskNo: string; label: string }[] = [];
  for (const p of linked) {
    for (const r of rows) {
      if (r.companyId === p.companyId && r.pjId === p.sheetPjId && r.taskNo) out.push({ projectId: p.id, taskNo: r.taskNo, label: `${r.taskNo} ${r.title}` });
    }
  }
  return out;
}
