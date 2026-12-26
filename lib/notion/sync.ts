/**
 * 職制ハブ → Notion の写しを 1 回走らせる（サーバの crontab が毎朝 POST /api/cron/notion-sync を呼ぶ）。
 * Notion に写す職制（shokusei.notion_sync、アーカイブしていないもの）ごとに：
 * 1. 親ページの下にその職制の「プロジェクト」「タスク」の DB が無ければ作り、あれば名前と列をそろえる（消されていれば作り直す）
 * 2. プロジェクト → タスクの順に、作る・直す・消す（ゴミ箱）を planSync で決めて書く。中身が同じ行は書かない
 * 別の職制の DB に置いてあるページ（職制で写すのをやめた・プロジェクトの職制が変わった）は、先にゴミ箱に入れる。
 * 1 行の失敗は記録して続ける（失敗した行の指紋は残さないので、次の回に書き直す）。
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { NotionKind } from "@/db/schema";
import { withBasePath } from "@/lib/base-path";
import { todayIso } from "@/lib/dates";
import { TASK_CLOSED_STATUSES } from "@/lib/status";
import {
  DB_DESCRIPTION,
  PROJECT_SCHEMA,
  planSync,
  projectDbTitle,
  projectProps,
  taskDbTitle,
  taskProps,
  taskSchema,
  type ProjectExportIn,
  type SyncPlan,
  type TaskExportIn,
} from "./export";
import type { NotionPort, NotionSchema } from "./types";

type Counts = { create: number; update: number; archive: number; unchanged: number };
export type NotionSyncResult = {
  ok: boolean;
  dryRun: boolean;
  shokusei: { name: string; projects: Counts; tasks: Counts }[];
  /** 写さなくなった職制のページをゴミ箱に入れた数。 */
  archivedElsewhere: number;
  errors: string[];
};

const closed = new Set<string>(TASK_CLOSED_STATUSES);

/** Notion に写す職制（アーカイブしていないもの）。 */
export async function loadNotionShokusei() {
  const S = schema.shokusei;
  return db
    .select({ id: S.id, name: S.name })
    .from(S)
    .where(and(eq(S.notionSync, true), isNull(S.archivedAt)))
    .orderBy(S.sortOrder, S.id);
}

/** 写す行を DB から読む（その職制の公開・アーカイブしていないプロジェクトと、そのタスク）。 */
export async function loadNotionExport(
  origin: string,
  shokuseiIds: readonly number[],
  today = todayIso(),
): Promise<{ projects: (ProjectExportIn & { shokuseiId: number })[]; tasks: (TaskExportIn & { shokuseiId: number })[] }> {
  if (shokuseiIds.length === 0) return { projects: [], tasks: [] };
  const P = schema.projects;
  const projects = await db
    .select()
    .from(P)
    .where(and(isNull(P.archivedAt), eq(P.isPrivate, false), inArray(P.shokuseiId, [...shokuseiIds])));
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

  const tasksOut = tasks.map((t) => {
    const p = projectById.get(t.projectId)!;
    return {
      id: t.id,
      projectId: t.projectId,
      shokuseiId: p.shokuseiId,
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

  const projectsOut = projects.map((p) => {
    const own = tasks.filter((t) => t.projectId === p.id);
    const open = own.filter((t) => !closed.has(t.status));
    const dues = open.map((t) => t.dueDate).filter((d): d is string => d !== null);
    const updated = [p.updatedAt, ...own.map((t) => t.updatedAt)].reduce((a, b) => (b > a ? b : a));
    return {
      id: p.id,
      shokuseiId: p.shokuseiId,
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

/** その職制の DB を用意する（無ければ作る・親ページが変わったら作り直す・消されていれば作り直す）。作り直したらその DB に写した行は忘れる。 */
async function ensureDatabase(port: NotionPort, shokuseiId: number, kind: NotionKind, parentPageId: string, title: string, schemaOf: NotionSchema) {
  const D = schema.notionDatabases;
  const [row] = await db.select().from(D).where(and(eq(D.shokuseiId, shokuseiId), eq(D.kind, kind)));
  if (row && row.parentPageId === parentPageId && (await port.updateDatabase(row.databaseId, { title, schema: schemaOf })) === "ok") return row.databaseId;
  const databaseId = await port.createDatabase({ parentPageId, title, description: DB_DESCRIPTION, schema: schemaOf });
  await db.transaction(async (tx) => {
    await tx.delete(schema.notionRows).where(and(eq(schema.notionRows.shokuseiId, shokuseiId), eq(schema.notionRows.kind, kind)));
    await tx
      .insert(D)
      .values({ shokuseiId, kind, parentPageId, databaseId })
      .onConflictDoUpdate({ target: [D.shokuseiId, D.kind], set: { parentPageId, databaseId, createdAt: new Date() } });
  });
  return databaseId;
}

async function existingRows(shokuseiId: number, kind: NotionKind) {
  const R = schema.notionRows;
  return db
    .select({ localId: R.localId, pageId: R.pageId, hash: R.fingerprint })
    .from(R)
    .where(and(eq(R.shokuseiId, shokuseiId), eq(R.kind, kind)));
}

async function saveRow(shokuseiId: number, kind: NotionKind, localId: number, pageId: string, hash: string) {
  const R = schema.notionRows;
  await db
    .insert(R)
    .values({ kind, localId, shokuseiId, pageId, fingerprint: hash })
    .onConflictDoUpdate({ target: [R.kind, R.localId], set: { shokuseiId, pageId, fingerprint: hash, syncedAt: new Date() } });
}

async function dropRow(kind: NotionKind, localId: number) {
  await db.delete(schema.notionRows).where(and(eq(schema.notionRows.kind, kind), eq(schema.notionRows.localId, localId)));
}

/** 計画を書く。 */
async function apply(port: NotionPort, shokuseiId: number, kind: NotionKind, databaseId: string, plan: SyncPlan, errors: string[], label: string) {
  const run = async (localId: number, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      errors.push(`${label} ${kind === "project" ? "プロジェクト" : "タスク"} ${localId}：${e instanceof Error ? e.message : String(e)}`);
    }
  };
  for (const c of plan.create) {
    await run(c.localId, async () => saveRow(shokuseiId, kind, c.localId, await port.createPage(databaseId, c.props), c.hash));
  }
  for (const u of plan.update) {
    await run(u.localId, async () => {
      // 人が Notion でページを消していたら作り直す
      const pageId = (await port.updatePage(u.pageId, u.props)) === "ok" ? u.pageId : await port.createPage(databaseId, u.props);
      await saveRow(shokuseiId, kind, u.localId, pageId, u.hash);
    });
  }
  for (const a of plan.archive) {
    await run(a.localId, async () => {
      await port.archivePage(a.pageId);
      await dropRow(kind, a.localId);
    });
  }
}

const counts = (p: SyncPlan): Counts => ({ create: p.create.length, update: p.update.length, archive: p.archive.length, unchanged: p.unchanged });

export async function runNotionSync(input: { port: NotionPort; parentPageId: string; origin: string; dryRun: boolean }): Promise<NotionSyncResult> {
  const { port, parentPageId, origin, dryRun } = input;
  const errors: string[] = [];
  const targets = await loadNotionShokusei();
  const targetIds = targets.map((s) => s.id);
  const data = await loadNotionExport(origin, targetIds);
  const results: NotionSyncResult["shokusei"] = [];

  // 別の職制の DB に置いてあるページ（職制で写すのをやめた・職制をアーカイブした・プロジェクトの職制が変わった）は、先にゴミ箱に入れる。
  // 先にやるのは、新しい職制の DB で作った行が古いページの記録を上書きして、古いページが残らないようにするため
  const R = schema.notionRows;
  const desiredShokusei = new Map<string, number>([
    ...data.projects.map((p) => [`project:${p.id}`, p.shokuseiId] as const),
    ...data.tasks.map((t) => [`task:${t.id}`, t.shokuseiId] as const),
  ]);
  const rows = await db.select({ kind: R.kind, localId: R.localId, shokuseiId: R.shokuseiId, pageId: R.pageId }).from(R);
  const stale = rows.filter((r) => {
    if (!targetIds.includes(r.shokuseiId)) return true;
    const want = desiredShokusei.get(`${r.kind}:${r.localId}`);
    return want !== undefined && want !== r.shokuseiId;
  });
  let archivedElsewhere = 0;
  if (!dryRun) {
    for (const r of stale) {
      try {
        await port.archivePage(r.pageId);
        await dropRow(r.kind, r.localId);
        archivedElsewhere++;
      } catch (e) {
        errors.push(`写さなくなったページ ${r.kind} ${r.localId}：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } else archivedElsewhere = stale.length;

  for (const s of targets) {
    const projects = data.projects.filter((p) => p.shokuseiId === s.id);
    const tasks = data.tasks.filter((t) => t.shokuseiId === s.id);
    const projectDesired = projects.map((p) => ({ localId: p.id, props: projectProps(p) }));
    if (dryRun) {
      const projectRows = await existingRows(s.id, "project");
      const pageOf = new Map(projectRows.map((r) => [r.localId, r.pageId]));
      results.push({
        name: s.name,
        projects: counts(planSync(projectDesired, projectRows)),
        tasks: counts(planSync(tasks.map((t) => ({ localId: t.id, props: taskProps(t, pageOf.get(t.projectId) ?? null) })), await existingRows(s.id, "task"))),
      });
      continue;
    }
    try {
      const projectDb = await ensureDatabase(port, s.id, "project", parentPageId, projectDbTitle(s.name), PROJECT_SCHEMA);
      const taskDb = await ensureDatabase(port, s.id, "task", parentPageId, taskDbTitle(s.name), taskSchema(projectDb));
      const projectPlan = planSync(projectDesired, await existingRows(s.id, "project"));
      await apply(port, s.id, "project", projectDb, projectPlan, errors, s.name);
      const pageOf = new Map((await existingRows(s.id, "project")).map((r) => [r.localId, r.pageId]));
      const taskPlan = planSync(
        tasks.map((t) => ({ localId: t.id, props: taskProps(t, pageOf.get(t.projectId) ?? null) })),
        await existingRows(s.id, "task"),
      );
      await apply(port, s.id, "task", taskDb, taskPlan, errors, s.name);
      results.push({ name: s.name, projects: counts(projectPlan), tasks: counts(taskPlan) });
    } catch (e) {
      // DB を用意できない（親ページに接続していない等）。その職制はやめて次へ
      errors.push(`${s.name}：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return { ok: errors.length === 0, dryRun, shokusei: results, archivedElsewhere, errors };
}
