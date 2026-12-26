/**
 * 職制ハブ → Notion の写しを 1 回走らせる（サーバの crontab が POST /api/cron/notion-sync を呼ぶ）。
 * 1. 親ページの下に「プロジェクト」「タスク」の DB が無ければ作り、あれば列をそろえる（消されていれば作り直す）
 * 2. プロジェクト → タスクの順に、作る・直す・消す（ゴミ箱）を planSync で決めて書く。中身が同じ行は書かない
 * 1 行の失敗は記録して続ける（次の回で中身が変わっていなくても書き直せるよう、失敗した行の指紋は残さない）。
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { NotionKind } from "@/db/schema";
import { withBasePath } from "@/lib/base-path";
import { todayIso } from "@/lib/dates";
import { TASK_CLOSED_STATUSES } from "@/lib/status";
import {
  DB_DESCRIPTION,
  PROJECT_DB_TITLE,
  PROJECT_SCHEMA,
  TASK_DB_TITLE,
  planSync,
  projectProps,
  taskProps,
  taskSchema,
  type ProjectExportIn,
  type SyncPlan,
  type TaskExportIn,
} from "./export";
import type { NotionPort, NotionSchema } from "./types";

export type NotionSyncResult = {
  ok: boolean;
  dryRun: boolean;
  projects: { create: number; update: number; archive: number; unchanged: number };
  tasks: { create: number; update: number; archive: number; unchanged: number };
  errors: string[];
};

const closed = new Set<string>(TASK_CLOSED_STATUSES);

/** 写す行を DB から読む。 */
export async function loadNotionExport(origin: string, today = todayIso()): Promise<{ projects: ProjectExportIn[]; tasks: TaskExportIn[] }> {
  const P = schema.projects;
  const projects = await db
    .select()
    .from(P)
    .where(and(isNull(P.archivedAt), eq(P.isPrivate, false)));
  if (projects.length === 0) return { projects: [], tasks: [] };
  const ids = projects.map((p) => p.id);
  const [shokusei, companies, brands, members, projectMembers, tasks] = await Promise.all([
    db.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei),
    db.select({ id: schema.companies.id, name: schema.companies.name }).from(schema.companies),
    db.select({ id: schema.brands.id, name: schema.brands.name }).from(schema.brands),
    db.select({ id: schema.members.id, name: schema.members.name }).from(schema.members),
    db.select().from(schema.projectMembers).where(inArray(schema.projectMembers.projectId, ids)),
    db.select().from(schema.tasks).where(inArray(schema.tasks.projectId, ids)),
  ]);
  const name = <T extends { id: number; name: string }>(rows: T[]) => {
    const m = new Map(rows.map((r) => [r.id, r.name]));
    return (id: number | null) => (id === null ? null : (m.get(id) ?? null));
  };
  const shokuseiName = name(shokusei);
  const companyName = name(companies);
  const brandName = name(brands);
  const memberName = name(members);
  const url = (projectId: number) => `${origin}${withBasePath(`/p/${projectId}`)}`;
  const titleOf = new Map(tasks.map((t) => [t.id, t.title]));
  const projectById = new Map(projects.map((p) => [p.id, p]));

  const tasksOut: TaskExportIn[] = tasks.map((t) => {
    const p = projectById.get(t.projectId)!;
    return {
      id: t.id,
      projectId: t.projectId,
      title: t.title,
      shokusei: shokuseiName(p.shokuseiId) ?? "",
      parentTitle: t.parentTaskId === null ? null : (titleOf.get(t.parentTaskId) ?? null),
      assignee: memberName(t.assigneeMemberId),
      status: t.status,
      startDate: t.startDate,
      dueDate: t.dueDate,
      completedAt: t.completedAt,
      receiverShokusei: shokuseiName(t.receiverShokuseiId),
      updatedOn: todayIso(t.updatedAt),
      url: url(t.projectId),
    };
  });

  const projectsOut: ProjectExportIn[] = projects.map((p) => {
    const own = tasks.filter((t) => t.projectId === p.id);
    const open = own.filter((t) => !closed.has(t.status));
    const dues = open.map((t) => t.dueDate).filter((d): d is string => d !== null);
    const updated = [p.updatedAt, ...own.map((t) => t.updatedAt)].reduce((a, b) => (b > a ? b : a));
    return {
      id: p.id,
      name: p.name,
      shokusei: shokuseiName(p.shokuseiId) ?? "",
      company: companyName(p.companyId),
      brand: brandName(p.brandId),
      status: p.status,
      owner: memberName(p.ownerMemberId),
      members: projectMembers.filter((m) => m.projectId === p.id).map((m) => memberName(m.memberId)).filter((n): n is string => n !== null),
      startDate: p.startDate,
      endDate: p.endDate,
      kgi: p.kgi,
      progressNote: p.progressNote,
      taskTotal: own.length,
      taskDone: own.filter((t) => t.status === "done").length,
      taskOverdue: dues.filter((d) => d < today).length,
      nextDue: dues.filter((d) => d >= today).sort()[0] ?? null,
      updatedOn: todayIso(updated),
      url: url(p.id),
    };
  });
  return { projects: projectsOut, tasks: tasksOut };
}

/** DB を用意する（無ければ作る・親ページが変わったら作り直す・消されていれば作り直す）。作り直したらその種類の写した行は忘れる。 */
async function ensureDatabase(port: NotionPort, kind: NotionKind, parentPageId: string, title: string, schemaOf: NotionSchema): Promise<string> {
  const [row] = await db.select().from(schema.notionDatabases).where(eq(schema.notionDatabases.kind, kind));
  if (row && row.parentPageId === parentPageId && (await port.updateDatabaseSchema(row.databaseId, schemaOf)) === "ok") return row.databaseId;
  const databaseId = await port.createDatabase({ parentPageId, title, description: DB_DESCRIPTION, schema: schemaOf });
  await db.transaction(async (tx) => {
    await tx.delete(schema.notionRows).where(eq(schema.notionRows.kind, kind));
    await tx
      .insert(schema.notionDatabases)
      .values({ kind, parentPageId, databaseId })
      .onConflictDoUpdate({ target: schema.notionDatabases.kind, set: { parentPageId, databaseId, createdAt: new Date() } });
  });
  return databaseId;
}

async function existingRows(kind: NotionKind) {
  return db
    .select({ localId: schema.notionRows.localId, pageId: schema.notionRows.pageId, hash: schema.notionRows.fingerprint })
    .from(schema.notionRows)
    .where(eq(schema.notionRows.kind, kind));
}

async function saveRow(kind: NotionKind, localId: number, pageId: string, hash: string) {
  await db
    .insert(schema.notionRows)
    .values({ kind, localId, pageId, fingerprint: hash })
    .onConflictDoUpdate({ target: [schema.notionRows.kind, schema.notionRows.localId], set: { pageId, fingerprint: hash, syncedAt: new Date() } });
}

/** 計画を書く。作ったページの ID を localId → pageId で返す（タスクのプロジェクト列に使う）。 */
async function apply(port: NotionPort, kind: NotionKind, databaseId: string, plan: SyncPlan, errors: string[]) {
  const label = kind === "project" ? "プロジェクト" : "タスク";
  const run = async (localId: number, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      errors.push(`${label} ${localId}：${e instanceof Error ? e.message : String(e)}`);
    }
  };
  for (const c of plan.create) {
    await run(c.localId, async () => saveRow(kind, c.localId, await port.createPage(databaseId, c.props), c.hash));
  }
  for (const u of plan.update) {
    await run(u.localId, async () => {
      // 人が Notion でページを消していたら作り直す
      const pageId = (await port.updatePage(u.pageId, u.props)) === "ok" ? u.pageId : await port.createPage(databaseId, u.props);
      await saveRow(kind, u.localId, pageId, u.hash);
    });
  }
  for (const a of plan.archive) {
    await run(a.localId, async () => {
      await port.archivePage(a.pageId);
      await db.delete(schema.notionRows).where(and(eq(schema.notionRows.kind, kind), eq(schema.notionRows.localId, a.localId)));
    });
  }
}

const counts = (p: SyncPlan) => ({ create: p.create.length, update: p.update.length, archive: p.archive.length, unchanged: p.unchanged });

export async function runNotionSync(input: { port: NotionPort; parentPageId: string; origin: string; dryRun: boolean }): Promise<NotionSyncResult> {
  const { port, parentPageId, origin, dryRun } = input;
  const errors: string[] = [];
  const data = await loadNotionExport(origin);
  const projectDesired = data.projects.map((p) => ({ localId: p.id, props: projectProps(p) }));

  if (dryRun) {
    // 書かない。今の写しと比べた件数だけ（タスクのプロジェクト列は今わかっているページで数える）
    const projectRows = await existingRows("project");
    const pageOf = new Map(projectRows.map((r) => [r.localId, r.pageId]));
    const taskDesired = data.tasks.map((t) => ({ localId: t.id, props: taskProps(t, pageOf.get(t.projectId) ?? null) }));
    return {
      ok: true,
      dryRun,
      projects: counts(planSync(projectDesired, projectRows)),
      tasks: counts(planSync(taskDesired, await existingRows("task"))),
      errors,
    };
  }

  const projectDb = await ensureDatabase(port, "project", parentPageId, PROJECT_DB_TITLE, PROJECT_SCHEMA);
  const taskDb = await ensureDatabase(port, "task", parentPageId, TASK_DB_TITLE, taskSchema(projectDb));

  const projectPlan = planSync(projectDesired, await existingRows("project"));
  await apply(port, "project", projectDb, projectPlan, errors);

  const pageOf = new Map((await existingRows("project")).map((r) => [r.localId, r.pageId]));
  const taskDesired = data.tasks.map((t) => ({ localId: t.id, props: taskProps(t, pageOf.get(t.projectId) ?? null) }));
  const taskPlan = planSync(taskDesired, await existingRows("task"));
  await apply(port, "task", taskDb, taskPlan, errors);

  return { ok: errors.length === 0, dryRun, projects: counts(projectPlan), tasks: counts(taskPlan), errors };
}
