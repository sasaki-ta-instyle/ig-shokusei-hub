/**
 * ホーム（/）の読み出し（サーバ専用）。数えるのは lib/pl、見せてよいかは lib/authz（can）に任せ、ここは候補を集めて絞るだけ。
 */
import "server-only";
import { and, eq, gte, inArray, isNull, lte, not } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { Actor } from "@/lib/authz";
import { TASK_CLOSED_STATUSES, isTaskClosed } from "@/lib/status";
import { monthEnd, monthStart, periodMonths, personalMonthly, shiftMonth, type LogForTotals, type PersonalMonthly } from "@/lib/pl";
import { loadReceivedOrders } from "@/app/p/_lib/data";

type PeriodLike = { id: number; startDate: string; endDate: string };

/** 自分が担当の、終わっていないタスク（見られるプロジェクトかどうかは呼び出し側で絞る）。 */
export async function loadMyOpenTasks(memberId: number) {
  return db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      projectId: schema.tasks.projectId,
      dueDate: schema.tasks.dueDate,
      status: schema.tasks.status,
    })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.assigneeMemberId, memberId),
        isNull(schema.tasks.completedAt),
        not(inArray(schema.tasks.status, [...TASK_CLOSED_STATUSES])),
      ),
    );
}

/** 自分が担当で、締め切りがその月のタスク（状態を問わない）。今月のタイルの「完了 / 全体」に使う。 */
export async function loadMyTasksDueIn(memberId: number, month: string) {
  return db
    .select({ id: schema.tasks.id, projectId: schema.tasks.projectId, status: schema.tasks.status })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.assigneeMemberId, memberId),
        gte(schema.tasks.dueDate, monthStart(month)),
        lte(schema.tasks.dueDate, monthEnd(month)),
      ),
    );
}

export type MyReceivedOrder = Awaited<ReturnType<typeof loadReceivedOrders>>[number];

/**
 * 自職制（primary ＋ 兼務）が受けたオーダーのうち、まだ動いているもの（終わっていない・未検収）で、
 * 担当が自分か未割り当てのもの。読み出しと閲覧の判定は職制 DB の「受けたオーダー」と同じ loadReceivedOrders。
 * アーカイブしたプロジェクトのものはホームに出さない（自分のタスクと同じ）。
 */
export async function loadMyReceivedOrders(actor: Actor): Promise<MyReceivedOrder[]> {
  const lists = await Promise.all([...actor.shokuseiIds].map((id) => loadReceivedOrders(actor, id)));
  const seen = new Set<number>();
  return lists
    .flat()
    .filter(({ task, project }) => {
      if (seen.has(task.id)) return false;
      seen.add(task.id);
      return (
        !isTaskClosed(task.status) &&
        task.acceptedAt === null &&
        (task.assigneeMemberId === actor.id || task.assigneeMemberId === null) &&
        project.archivedAt === null &&
        project.status !== "archived"
      );
    })
    .sort((a, b) => (a.task.dueDate ?? "9999").localeCompare(b.task.dueDate ?? "9999") || a.task.id - b.task.id);
}

/** 自分の今期の月別（承認済みの時間・コスト、未承認、前年同月の時間）。ログは week_start の月に数える。 */
export async function loadMyMonthly(memberId: number, period: PeriodLike): Promise<PersonalMonthly> {
  const months = periodMonths(period.startDate, period.endDate);
  const prevFirst = monthStart(shiftMonth(months[0], -12));
  const prevLast = monthEnd(shiftMonth(months[months.length - 1], -12));
  const logsIn = (from: string, to: string) =>
    db
      .select({
        shokuseiId: schema.workLogs.shokuseiId,
        weekStart: schema.workLogs.weekStart,
        hours: schema.workLogs.hours,
        approvedAt: schema.workLogs.approvedAt,
      })
      .from(schema.workLogs)
      .where(and(eq(schema.workLogs.memberId, memberId), gte(schema.workLogs.weekStart, from), lte(schema.workLogs.weekStart, to)));
  const [cur, prev, rates] = await Promise.all([
    // 期の範囲は台帳（lib/pl/queries の loadLedger）と同じ：week_start が期の開始日〜終了日
    logsIn(period.startDate, period.endDate),
    logsIn(prevFirst, prevLast),
    db
      .select({ shokuseiId: schema.shokuseiRates.shokuseiId, rate: schema.shokuseiRates.hourlyRate })
      .from(schema.shokuseiRates)
      .where(eq(schema.shokuseiRates.periodId, period.id)),
  ]);
  const rateBy = new Map(rates.map((r) => [r.shokuseiId, r.rate]));
  const toLog = (l: (typeof cur)[number]): LogForTotals => ({
    taskId: null,
    memberId,
    shokuseiId: l.shokuseiId,
    weekStart: l.weekStart,
    hours: Number(l.hours),
    approved: l.approvedAt !== null,
  });
  return personalMonthly(months, cur.map(toLog), prev.map(toLog), (shokuseiId) => rateBy.get(shokuseiId) ?? null);
}

/** 会社名（タスクの「仕事」の下に添える）。 */
export async function loadCompanyNames(): Promise<Map<number, string>> {
  const rows = await db.select({ id: schema.companies.id, name: schema.companies.name }).from(schema.companies);
  return new Map(rows.map((r) => [r.id, r.name]));
}

