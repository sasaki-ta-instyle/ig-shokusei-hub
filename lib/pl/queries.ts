/**
 * DB から lib/pl の入力を集める（サーバ専用）。計算は ./pl などの純関数に任せる。
 * 権限チェックはしない。呼ぶ側で assertCan(actor, "pl.view", { shokuseiId }) などを済ませること。
 *
 * 実績（PL・台帳・財布）は承認済みのログだけで数える（spec §4）。
 * 未承認のログは実績に入れず、unapproved として別に返す（画面で「未承認 ◯h」と並べる）。
 */
import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { mondayOf, todayIso } from "@/lib/dates";
import { buildLedger, sameKindComparison, type Ledger, type LedgerTaskIn } from "./ledger";
import { laborCost, logHours } from "./labor";
import { computeShokuseiPl, type CompanyPl, type ShokuseiPlInput, type ShokuseiPlResult } from "./pl";
import type { CompanyIn, TaskIn } from "./types";

/** 承認済みのログだけ（実績に入る）。 */
const approvedLog = isNotNull(schema.workLogs.approvedAt);
/** 未承認のログ。 */
const unapprovedLog = isNull(schema.workLogs.approvedAt);

export type PeriodRow = typeof schema.periods.$inferSelect;

export async function getPeriod(periodId: number): Promise<PeriodRow> {
  const [p] = await db.select().from(schema.periods).where(eq(schema.periods.id, periodId)).limit(1);
  if (!p) throw new Error(`period ${periodId} not found`);
  return p;
}

/** is_current の期。無ければ最新の期。期が 1 件も無ければ null。 */
export async function getCurrentPeriod(): Promise<PeriodRow | null> {
  const [cur] = await db.select().from(schema.periods).where(eq(schema.periods.isCurrent, true)).limit(1);
  if (cur) return cur;
  const [latest] = await db.select().from(schema.periods).orderBy(sql`${schema.periods.startDate} desc`).limit(1);
  return latest ?? null;
}

export async function getHourlyRate(shokuseiId: number, periodId: number): Promise<number> {
  const [r] = await db
    .select({ rate: schema.shokuseiRates.hourlyRate })
    .from(schema.shokuseiRates)
    .where(and(eq(schema.shokuseiRates.shokuseiId, shokuseiId), eq(schema.shokuseiRates.periodId, periodId)))
    .limit(1);
  if (!r) throw new Error(`社内時間単価が未登録です（shokusei=${shokuseiId}, period=${periodId}）`);
  return r.rate;
}

/** 期の会社一覧（売上予算付き。未登録は 0）。 */
export async function loadCompanies(periodId: number): Promise<CompanyIn[]> {
  const rows = await db
    .select({
      id: schema.companies.id,
      businessType: schema.companies.businessType,
      salesBudget: schema.companyBudgets.salesBudget,
    })
    .from(schema.companies)
    .leftJoin(
      schema.companyBudgets,
      and(eq(schema.companyBudgets.companyId, schema.companies.id), eq(schema.companyBudgets.periodId, periodId)),
    )
    .orderBy(asc(schema.companies.sortOrder));
  return rows.map((r) => ({ id: r.id, businessType: r.businessType, salesBudget: r.salesBudget ?? 0 }));
}

/**
 * 職制×期の PL 入力を DB から集める。
 * - タスク：この職制が依頼元（プロジェクトの職制）か受け手のもの。検収済みは検収日が期内のもの、未検収はすべて（約束済み）
 * - ログ：この職制として書かれ、週が期内で、承認済みのもの
 * - 社外支出：この職制・この期のもの
 */
export async function loadShokuseiPlInput(
  shokuseiId: number,
  periodId: number,
  options: { today?: string } = {},
): Promise<ShokuseiPlInput> {
  const period = await getPeriod(periodId);
  const today = options.today ?? todayIso();

  const [hourlyRate, companies, ratioRows, assignmentRows, taskRows, logRows, expenseRows] = await Promise.all([
    getHourlyRate(shokuseiId, periodId),
    loadCompanies(periodId),
    db
      .select()
      .from(schema.ratios)
      .where(and(eq(schema.ratios.shokuseiId, shokuseiId), eq(schema.ratios.periodId, periodId))),
    db
      .select()
      .from(schema.assignments)
      .where(and(eq(schema.assignments.shokuseiId, shokuseiId), eq(schema.assignments.periodId, periodId))),
    db
      .select({
        id: schema.tasks.id,
        requesterShokuseiId: schema.projects.shokuseiId,
        receiverShokuseiId: schema.tasks.receiverShokuseiId,
        companyId: schema.projects.companyId,
        orderAmount: schema.tasks.orderAmount,
        acceptedAt: schema.tasks.acceptedAt,
        status: schema.tasks.status,
      })
      .from(schema.tasks)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.tasks.projectId))
      .where(
        and(
          or(eq(schema.projects.shokuseiId, shokuseiId), eq(schema.tasks.receiverShokuseiId, shokuseiId)),
          or(
            and(gte(schema.tasks.acceptedAt, period.startDate), lte(schema.tasks.acceptedAt, period.endDate)),
            isNull(schema.tasks.acceptedAt),
          ),
        ),
      ),
    db
      .select({
        memberId: schema.workLogs.memberId,
        shokuseiId: schema.workLogs.shokuseiId,
        companyId: schema.workLogs.companyId,
        weekStart: schema.workLogs.weekStart,
        hours: schema.workLogs.hours,
      })
      .from(schema.workLogs)
      .where(
        and(
          eq(schema.workLogs.shokuseiId, shokuseiId),
          gte(schema.workLogs.weekStart, period.startDate),
          lte(schema.workLogs.weekStart, period.endDate),
          approvedLog,
        ),
      ),
    db
      .select()
      .from(schema.expenses)
      .where(and(eq(schema.expenses.shokuseiId, shokuseiId), eq(schema.expenses.periodId, periodId))),
  ]);

  const tasks: TaskIn[] = taskRows.map(({ status, ...t }) => ({ ...t, canceled: status === "canceled" }));

  return {
    shokuseiId,
    hourlyRate,
    companies,
    ratios: ratioRows.map((r) => ({
      businessType: r.businessType,
      ratioPct: Number(r.ratioPct),
      mediaPct: Number(r.mediaPct),
    })),
    assignments: assignmentRows.map((a) => ({ companyId: a.companyId, startMonth: a.startMonth, endMonth: a.endMonth })),
    tasks,
    logs: logRows.map((l) => ({ ...l, hours: Number(l.hours) })),
    expenses: expenseRows.map((e) => ({
      shokuseiId: e.shokuseiId,
      companyId: e.companyId,
      kind: e.kind,
      status: e.status,
      amount: e.amount,
    })),
    today,
    asOfWeekStart: mondayOf(today),
    periodEnd: period.endDate,
  };
}

/** 未承認の時間と、承認されたら増える人件費（実績には入れない）。 */
export type Unapproved = { hours: number; laborCost: number };

/** 職制×期の未承認ログ（その職制として書かれ、週が期内のもの）。 */
export async function getShokuseiUnapproved(shokuseiId: number, periodId: number): Promise<Unapproved> {
  const period = await getPeriod(periodId);
  const [rate, rows] = await Promise.all([
    getHourlyRate(shokuseiId, periodId),
    db
      .select({
        memberId: schema.workLogs.memberId,
        shokuseiId: schema.workLogs.shokuseiId,
        companyId: schema.workLogs.companyId,
        weekStart: schema.workLogs.weekStart,
        hours: schema.workLogs.hours,
      })
      .from(schema.workLogs)
      .where(
        and(
          eq(schema.workLogs.shokuseiId, shokuseiId),
          gte(schema.workLogs.weekStart, period.startDate),
          lte(schema.workLogs.weekStart, period.endDate),
          unapprovedLog,
        ),
      ),
  ]);
  const logs = rows.map((l) => ({ ...l, hours: Number(l.hours) }));
  return { hours: logHours(logs, shokuseiId), laborCost: laborCost(logs, shokuseiId, rate) };
}

/** 職制×期の PL・会社別内訳・財布（実績は承認済みログのみ）＋ 未承認の時間。 */
export async function getShokuseiPl(
  shokuseiId: number,
  periodId: number,
  options: { today?: string } = {},
): Promise<ShokuseiPlResult & { unapproved: Unapproved }> {
  const [input, unapproved] = await Promise.all([
    loadShokuseiPlInput(shokuseiId, periodId, options),
    getShokuseiUnapproved(shokuseiId, periodId),
  ]);
  return { ...computeShokuseiPl(input), unapproved };
}

/** その期の直前の期（終了日が開始日より前で、いちばん新しいもの）。無ければ null。 */
export async function getPreviousPeriod(period: PeriodRow): Promise<PeriodRow | null> {
  const [p] = await db
    .select()
    .from(schema.periods)
    .where(lt(schema.periods.endDate, period.startDate))
    .orderBy(sql`${schema.periods.endDate} desc`)
    .limit(1);
  return p ?? null;
}

/**
 * メンバー×期の台帳の入力を集めて計算する。
 * - ログ：本人の、週が期内のもの（承認済み・未承認とも。数えるのは承認済みだけ）
 * - タスク：本人の担当で、開始か締め切りが期内のもの ＋ 本人がログを書いたタスク
 */
async function loadLedger(memberId: number, period: PeriodRow): Promise<Ledger> {
  const logRows = await db
    .select({
      shokuseiId: schema.workLogs.shokuseiId,
      companyId: schema.workLogs.companyId,
      projectId: schema.workLogs.projectId,
      taskId: schema.workLogs.taskId,
      hours: schema.workLogs.hours,
      approvedAt: schema.workLogs.approvedAt,
    })
    .from(schema.workLogs)
    .where(
      and(
        eq(schema.workLogs.memberId, memberId),
        gte(schema.workLogs.weekStart, period.startDate),
        lte(schema.workLogs.weekStart, period.endDate),
      ),
    );
  const loggedTaskIds = [...new Set(logRows.map((l) => l.taskId).filter((v): v is number => v !== null))];
  const inPeriod = (col: typeof schema.tasks.dueDate | typeof schema.tasks.startDate) =>
    and(gte(col, period.startDate), lte(col, period.endDate));

  const taskRows = await db
    .select({
      id: schema.tasks.id,
      projectId: schema.tasks.projectId,
      title: schema.tasks.title,
      kpi: schema.tasks.kpi,
      dueDate: schema.tasks.dueDate,
      completedAt: schema.tasks.completedAt,
      status: schema.tasks.status,
      estimatedHours: schema.tasks.estimatedHours,
      judgement: schema.tasks.judgement,
      judgementReason: schema.tasks.judgementReason,
    })
    .from(schema.tasks)
    .where(
      or(
        and(
          eq(schema.tasks.assigneeMemberId, memberId),
          or(inPeriod(schema.tasks.dueDate), inPeriod(schema.tasks.startDate)),
        ),
        loggedTaskIds.length > 0 ? inArray(schema.tasks.id, loggedTaskIds) : sql`false`,
      ),
    );
  const tasks: LedgerTaskIn[] = taskRows.map((t) => ({
    ...t,
    estimatedHours: t.estimatedHours === null ? null : Number(t.estimatedHours),
  }));

  const projectIds = [
    ...new Set([...tasks.map((t) => t.projectId), ...logRows.map((l) => l.projectId).filter((v): v is number => v !== null)]),
  ];
  const [projects, companies, shokusei, rates] = await Promise.all([
    projectIds.length > 0
      ? db
          .select({
            id: schema.projects.id,
            name: schema.projects.name,
            companyId: schema.projects.companyId,
            kgi: schema.projects.kgi,
            kgiResult: schema.projects.kgiResult,
          })
          .from(schema.projects)
          .where(inArray(schema.projects.id, projectIds))
      : Promise.resolve([]),
    db.select({ id: schema.companies.id, name: schema.companies.name }).from(schema.companies),
    db.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei),
    db
      .select({ shokuseiId: schema.shokuseiRates.shokuseiId, rate: schema.shokuseiRates.hourlyRate })
      .from(schema.shokuseiRates)
      .where(eq(schema.shokuseiRates.periodId, period.id)),
  ]);

  return buildLedger({
    logs: logRows.map((l) => ({
      shokuseiId: l.shokuseiId,
      companyId: l.companyId,
      projectId: l.projectId,
      taskId: l.taskId,
      hours: Number(l.hours),
      approved: l.approvedAt !== null,
    })),
    tasks,
    projects,
    companies,
    shokusei,
    rates: new Map(rates.map((r) => [r.shokuseiId, r.rate])),
  });
}

export type MemberLedger = {
  ledger: Ledger;
  /** 前の期と比べた同じ種類のタスクの時間。前の期のデータが無ければ空。 */
  comparison: ReturnType<typeof sameKindComparison>;
};

/** メンバー×期の台帳。呼ぶ側で assertCan(actor, "ledger.view", memberRef) を済ませること。 */
export async function getMemberLedger(memberId: number, periodId: number): Promise<MemberLedger> {
  const period = await getPeriod(periodId);
  const ledger = await loadLedger(memberId, period);
  const prev = await getPreviousPeriod(period);
  if (!prev) return { ledger, comparison: [] };
  const prevLedger = await loadLedger(memberId, prev);
  const rows = (l: Ledger) =>
    l.clients.flatMap((c) =>
      c.projects.flatMap((g) => g.rows.flatMap((r) => (r.kind === "task" ? [{ title: r.task.title, hours: r.hours }] : []))),
    );
  return { ledger, comparison: sameKindComparison(rows(ledger), rows(prevLedger)) };
}

/** 会社別：その会社について、各職制の PL の行（アーカイブしていない全職制）。 */
export async function getCompanyPls(
  companyId: number,
  periodId: number,
  options: { today?: string } = {},
): Promise<{ shokuseiId: number; pl: CompanyPl | null }[]> {
  const list = await db
    .select({ id: schema.shokusei.id })
    .from(schema.shokusei)
    .where(isNull(schema.shokusei.archivedAt))
    .orderBy(asc(schema.shokusei.sortOrder));
  const out: { shokuseiId: number; pl: CompanyPl | null }[] = [];
  for (const s of list) {
    const result = await getShokuseiPl(s.id, periodId, options);
    out.push({ shokuseiId: s.id, pl: result.byCompany.find((c) => c.companyId === companyId) ?? null });
  }
  return out;
}
