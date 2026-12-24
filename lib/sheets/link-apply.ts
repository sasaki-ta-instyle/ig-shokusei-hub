/**
 * 職制DB と会社DB をつなぐ（spec §11「職制DB とつなぐ」）の DB 側：今の状態を読み（loadLinkInput）、
 * 計画（lib/sheets/link-plan.ts の planCompanyLinks）を 1 トランザクションで反映し（applyLinkActions）、結果を company_sheet_syncs に残す。
 *
 * - 毎回の読み込み（lib/sheets/sync.ts）で写しの入れ替えが成功した後に、会社ごとに呼ぶ。失敗しても写しの入れ替えは失敗にしない
 * - 会社DB（スプレッドシート・写し）には書かない。書くのは職制DB の projects / tasks だけ
 * - 守りで止めたとき（held）は何も書かず、止めたことと件数・日時だけを残す
 * - 削除・中止は書く直前にもう一度確かめる（読んだ後にログ・検収が入っていたら、削除 → 中止 → 切り離すの順に弱める）
 * - 通知は出さない（画面に印を出すだけ）
 */
import { and, asc, eq, inArray, isNotNull, isNull, max, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DbClient } from "@/db/client";
import { todayIso } from "@/lib/dates";
import { pendingFields } from "@/lib/order-response";
import { syncProjectMembersMany } from "@/lib/projects/sync-members";
import { planCompanyLinks, type LinkAction, type LinkInput, type LinkPlan, type PlanLinkedProject } from "./link-plan";

type Tx = Parameters<Parameters<DbClient["transaction"]>[0]>[0];
type Q = DbClient | Tx;

export type LinkStatus = "applied" | "held" | "failed";
export type LinkOutcome = { status: LinkStatus; affected: number; linked: number; actions: number; error?: string };

/** 並べた読み込みを順番に待つ（Promise.all と同じ形で、同じ接続に同時に投げない）。 */
async function inOrder<T extends readonly unknown[]>(items: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  const out: unknown[] = [];
  for (const it of items) out.push(await it);
  return out as { -readonly [K in keyof T]: Awaited<T[K]> };
}

/** つながっている（線が切れていない・アーカイブしていない）仮想プロジェクトの条件。 */
export const activeLinkWhere = (companyId: number) =>
  and(
    eq(schema.projects.companyId, companyId),
    isNotNull(schema.projects.sheetPjId),
    isNull(schema.projects.sheetUnlinkedAt),
    isNull(schema.projects.archivedAt),
  )!;

/** 1 社分の今の状態（写し・メンバー・つながっている仮想プロジェクトと、追いかけているオーダー）。onlyProjectIds で絞れる。 */
export async function loadLinkInput(q: Q, companyId: number, onlyProjectIds?: readonly number[]): Promise<LinkInput> {
  const P = schema.projects;
  const T = schema.tasks;
  // トランザクションの中で呼ぶので、同じ接続に同時に投げずに順番に読む（drizzle のクエリは await したときに走る）
  const [projects, tasks, members, shokusei, linkedRows] = await inOrder([
    q
      .select({ pjId: schema.sheetProjects.pjId, name: schema.sheetProjects.name, shokuseiId: schema.sheetProjects.shokuseiId })
      .from(schema.sheetProjects)
      .where(eq(schema.sheetProjects.companyId, companyId)),
    q
      .select({
        taskNo: schema.sheetTasks.taskNo,
        pjId: schema.sheetTasks.pjId,
        title: schema.sheetTasks.title,
        startDate: schema.sheetTasks.startDate,
        dueDate: schema.sheetTasks.dueDate,
        status: schema.sheetTasks.status,
        inArchiveTab: schema.sheetTasks.inArchiveTab,
        assigneeMemberId: schema.sheetTasks.assigneeMemberId,
        collaboratorMemberIds: schema.sheetTasks.collaboratorMemberIds,
      })
      .from(schema.sheetTasks)
      .where(eq(schema.sheetTasks.companyId, companyId))
      .orderBy(asc(schema.sheetTasks.sortOrder)),
    q
      .select({
        id: schema.members.id,
        primaryShokuseiId: schema.members.primaryShokuseiId,
        isExternal: schema.members.isExternal,
        archivedAt: schema.members.archivedAt,
      })
      .from(schema.members),
    q.select({ id: schema.shokusei.id }).from(schema.shokusei).where(isNull(schema.shokusei.archivedAt)),
    q
      .select({
        id: P.id,
        pjId: P.sheetPjId,
        shokuseiId: P.shokuseiId,
        name: P.name,
        startDate: P.startDate,
        endDate: P.endDate,
        hasLogs: sql<boolean>`exists (select 1 from work_logs l where l.project_id = ${P.id})`,
        hasAcceptedOrders: sql<boolean>`exists (select 1 from tasks a where a.project_id = ${P.id} and a.accepted_at is not null)`,
      })
      .from(P)
      .where(onlyProjectIds ? and(activeLinkWhere(companyId), inArray(P.id, [...onlyProjectIds])) : activeLinkWhere(companyId)),
  ]);
  const linked: PlanLinkedProject[] = linkedRows.map((r) => ({ ...r, pjId: r.pjId!, hasLogs: r.hasLogs === true, hasAcceptedOrders: r.hasAcceptedOrders === true }));
  const orderRows =
    linked.length === 0
      ? []
      : await q
          .select({
            id: T.id,
            projectId: T.projectId,
            sheetTaskNo: T.sheetTaskNo,
            receiverShokuseiId: T.receiverShokuseiId,
            assigneeMemberId: T.assigneeMemberId,
            title: T.title,
            startDate: T.startDate,
            dueDate: T.dueDate,
            acceptedAt: T.acceptedAt,
            hasLogs: sql<boolean>`exists (select 1 from work_logs l where l.task_id = ${T.id})`,
            hasReorders: sql<boolean>`exists (select 1 from tasks c where c.parent_task_id = ${T.id})`,
          })
          .from(T)
          .where(and(inArray(T.projectId, linked.map((p) => p.id)), isNotNull(T.sheetTaskNo), isNull(T.sheetChangedAt)));
  return {
    projects,
    tasks,
    members: members.map((m) => ({ id: m.id, primaryShokuseiId: m.primaryShokuseiId, eligible: !m.isExternal && m.archivedAt === null })),
    activeShokuseiIds: new Set(shokusei.map((s) => s.id)),
    linked,
    orders: orderRows
      // 会社DB から来たオーダーはいつも受け手がある（無いものは人が依頼を取り消した形。追いかけない）
      .filter((o) => o.receiverShokuseiId !== null)
      .map((o) => ({
        id: o.id,
        projectId: o.projectId,
        sheetTaskNo: o.sheetTaskNo!,
        receiverShokuseiId: o.receiverShokuseiId!,
        assigneeMemberId: o.assigneeMemberId,
        title: o.title,
        startDate: o.startDate,
        dueDate: o.dueDate,
        accepted: o.acceptedAt !== null,
        hasLogs: o.hasLogs === true,
        hasReorders: o.hasReorders === true,
      })),
  };
}

const noLogs = (taskId: number) => sql`not exists (select 1 from work_logs l where l.task_id = ${taskId})`;
const noReorders = (taskId: number) => sql`not exists (select 1 from tasks c where c.parent_task_id = ${taskId})`;

/** 切り離す（検収済みなど。会社DB で変わった印だけ）。 */
async function detach(tx: Tx, taskId: number, today: string, now: Date) {
  await tx.update(schema.tasks).set({ sheetChangedAt: today, updatedAt: now }).where(eq(schema.tasks.id, taskId));
}

/** 中止（検収前だけ）。読んだ後に検収されていたら切り離すだけにする。 */
async function cancel(tx: Tx, taskId: number, today: string, now: Date) {
  const r = await tx
    .update(schema.tasks)
    .set({ status: "canceled", completedAt: null, sheetChangedAt: today, updatedAt: now })
    .where(and(eq(schema.tasks.id, taskId), isNull(schema.tasks.acceptedAt)))
    .returning({ id: schema.tasks.id });
  if (r.length === 0) await detach(tx, taskId, today, now);
}

/** 計画を反映する（呼ぶ側がトランザクションを張る）。 */
export async function applyLinkActions(tx: Tx, actions: readonly LinkAction[], now: Date): Promise<void> {
  const today = todayIso(now);
  const nextOrder = new Map<number, number>();
  for (const a of actions) {
    switch (a.kind) {
      case "updateProject":
        await tx
          .update(schema.projects)
          .set({ name: a.name, startDate: a.startDate, endDate: a.endDate, updatedAt: now })
          .where(eq(schema.projects.id, a.projectId));
        break;
      case "archiveProject":
        await tx
          .update(schema.projects)
          .set({ status: "archived", archivedAt: now, sheetUnlinkedAt: today, updatedAt: now })
          .where(eq(schema.projects.id, a.projectId));
        break;
      case "unlinkProject":
        await tx.update(schema.projects).set({ sheetUnlinkedAt: today, updatedAt: now }).where(eq(schema.projects.id, a.projectId));
        break;
      case "deleteOrder": {
        // 読んだ後にログ・再依頼・検収が入っていたら消さずに中止へ（中止も無理なら切り離すだけ）
        const r = await tx
          .delete(schema.tasks)
          .where(and(eq(schema.tasks.id, a.taskId), isNull(schema.tasks.acceptedAt), noLogs(a.taskId), noReorders(a.taskId)))
          .returning({ id: schema.tasks.id });
        if (r.length === 0) await cancel(tx, a.taskId, today, now);
        break;
      }
      case "cancelOrder":
        await cancel(tx, a.taskId, today, now);
        break;
      case "detachOrder":
        await detach(tx, a.taskId, today, now);
        break;
      case "updateOrder":
        // 件名・開始・期日だけ。返事は戻さない（会社DB の期日の揺れで毎回返事待ちにしないため）
        await tx
          .update(schema.tasks)
          .set({ title: a.title, startDate: a.startDate, dueDate: a.dueDate, updatedAt: now })
          .where(and(eq(schema.tasks.id, a.taskId), isNull(schema.tasks.acceptedAt)));
        break;
      case "createOrder": {
        let order = nextOrder.get(a.projectId);
        if (order === undefined) {
          const [{ m }] = await tx.select({ m: max(schema.tasks.sortOrder) }).from(schema.tasks).where(eq(schema.tasks.projectId, a.projectId));
          order = m ?? 0;
        }
        order += 10;
        nextOrder.set(a.projectId, order);
        await tx.insert(schema.tasks).values({
          projectId: a.projectId,
          title: a.title,
          assigneeMemberId: a.assigneeMemberId,
          startDate: a.startDate,
          dueDate: a.dueDate,
          receiverShokuseiId: a.receiverShokuseiId,
          // 金額は未定（頼んだ側が検収の前に決める）。返事は今のオーダーと同じ流れ（返事待ちから）
          orderAmount: null,
          ...pendingFields(today),
          sheetTaskNo: a.sheetTaskNo,
          sortOrder: order,
        });
        break;
      }
      default: {
        const never: never = a;
        throw new Error(`unknown link action: ${JSON.stringify(never)}`);
      }
    }
  }
}

async function recordOutcome(q: Q, companyId: number, now: Date, o: LinkOutcome) {
  await q
    .update(schema.companySheetSyncs)
    .set({ linkSyncedAt: now, linkStatus: o.status, linkAffected: o.affected, linkLinked: o.linked, linkError: o.error ?? null })
    .where(eq(schema.companySheetSyncs.companyId, companyId));
}

/**
 * 1 社分の追いかけ（写しの入れ替えが成功した後に呼ぶ）。force は守りを越える（管理者の「今すぐ読み込む」）。
 * 失敗は投げずに failed として残す（写しの入れ替えは成功のまま）。
 */
export async function reconcileCompanyLinks(
  companyId: number,
  opts: { force?: boolean; now?: Date } = {},
  q: DbClient = defaultDb,
): Promise<LinkOutcome> {
  const now = opts.now ?? new Date();
  let plan: LinkPlan | null = null;
  try {
    plan = await q.transaction(async (tx) => {
      const input = await loadLinkInput(tx, companyId);
      const p = planCompanyLinks(input, { force: opts.force === true });
      if (!p.held) {
        await applyLinkActions(tx, p.actions, now);
        // メンバーは会社DB の担当・関わる人と、オーダーの入れ替えで変わった自職制のタスクから決め直す（外れた・しまったものは会社DB の分が抜ける）
        await syncProjectMembersMany(tx, input.linked.map((l) => l.id));
      }
      return p;
    });
    const outcome: LinkOutcome = { status: plan.held ? "held" : "applied", affected: plan.affected, linked: plan.linked, actions: plan.actions.length };
    await recordOutcome(q, companyId, now, outcome);
    return outcome;
  } catch (err) {
    console.error(`[sheet-link] company ${companyId}: 職制DB への反映に失敗`, err);
    const outcome: LinkOutcome = {
      status: "failed",
      affected: plan?.affected ?? 0,
      linked: plan?.linked ?? 0,
      actions: 0,
      error: `職制DB への反映に失敗しました（${err instanceof Error ? err.message.slice(0, 200) : "不明なエラー"}）`,
    };
    try {
      await recordOutcome(q, companyId, now, outcome);
    } catch (recordErr) {
      console.error(`[sheet-link] company ${companyId}: 結果の記録にも失敗`, recordErr);
    }
    return outcome;
  }
}

/** 受けた直後：その仮想プロジェクトのオーダーを作り、メンバーを決める（守りは関係ない。やめるものは無い）。 */
export async function createOrdersForNewLink(tx: Tx, companyId: number, projectId: number, now: Date): Promise<number> {
  const plan = planCompanyLinks(await loadLinkInput(tx, companyId, [projectId]), { force: true });
  const creates = plan.actions.filter((a) => a.kind === "createOrder");
  await applyLinkActions(tx, creates, now);
  await syncProjectMembersMany(tx, [projectId]);
  return creates.length;
}
