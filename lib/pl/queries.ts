/**
 * DB から lib/pl の入力を集める（サーバ専用）。計算は ./pl などの純関数に任せる。
 * 権限チェックはしない。呼ぶ側で assertCan(actor, "pl.view", { shokuseiId }) などを済ませること。
 *
 * 実績（PL・台帳・財布）は承認済みのログだけで数える（spec §4）。
 * 未承認のログは実績に入れず、unapproved として別に返す（画面で「未承認 ◯h」と並べる）。
 */
import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, notExists, or, sql } from "drizzle-orm";
import { employeesOnly } from "@/lib/members/scope";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db/client";
import { mondayOf, todayIso } from "@/lib/dates";
import { buildLedger, sameKindComparison, type Ledger, type LedgerTaskIn } from "./ledger";
import { laborCost, logHours } from "./labor";
import {
  isExpensedOn,
  makeWageLookup,
  salaryOn,
  type Allowance,
  type EmploymentChangeIn,
  type GradeChangeIn,
  type MemberTool,
  type PerHeadCost,
  type WageLookup,
  type WorkRule,
} from "./wage";
import { PERIOD_MONTHS } from "./budget";
import { monthlyActual, sumPl, sumPlanPl } from "./monthly";
import { halfOf, periodMonths, shiftMonth } from "./months";
import { monthlyPayroll, type PayrollMonth } from "./payroll";
import { personCost, type PersonCost, type PersonCostAccountIn } from "./person-cost";
import { parsePlanSnapshot } from "./plan";
import { shokuseiToolExpenses, type ShokuseiToolIn } from "./shokusei-tools";
import { staffPayExpenses } from "./staff-pay";
import { computeAgency, type AgencyContractIn, type AgencyResult } from "./agency";
import { computeShokuseiPl, planPl, type CompanyPl, type PlPlanResult, type PlResult, type ShokuseiPlInput, type ShokuseiPlResult } from "./pl";
import type { CompanyRatioSet } from "./company-ratio";
import type { CompanyIn, TaskIn } from "./types";

/**
 * 再依頼の親タスク（tasks の別名）。依頼元を出すクエリは
 * `.leftJoin(parentTasks, eq(parentTasks.id, schema.tasks.parentTaskId))` を足して requesterShokuseiSql を使う。
 */
export const parentTasks = alias(schema.tasks, "parent_task");

/** 依頼元の職制（lib/pl/orders.ts の requesterOf と同じ式）：親の受け手、無ければプロジェクトの職制。projects と parentTasks の join が要る。 */
export const requesterShokuseiSql = sql<number>`coalesce(${parentTasks.receiverShokuseiId}, ${schema.projects.shokuseiId})`.mapWith(Number);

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

/** 勤務ルール（適用日の順）。 */
export async function loadWorkRules(): Promise<WorkRule[]> {
  const rows = await db.select().from(schema.workRules).orderBy(asc(schema.workRules.effectiveOn));
  return rows.map((r) => ({
    effectiveOn: r.effectiveOn,
    startTime: r.startTime,
    endTime: r.endTime,
    breakMinutes: r.breakMinutes,
    fixedOvertimeHours: Number(r.fixedOvertimeHours),
    overtimePremium: Number(r.overtimePremium),
    summerLeaveDays: r.summerLeaveDays,
    yearEndFrom: r.yearEndFrom,
    yearEndTo: r.yearEndTo,
  }));
}

function groupByMember<T extends { memberId: number }>(rows: readonly T[]): Map<number, Omit<T, "memberId">[]> {
  const out = new Map<number, Omit<T, "memberId">[]>();
  for (const { memberId, ...rest } of rows) {
    const list = out.get(memberId);
    if (list) list.push(rest);
    else out.set(memberId, [rest]);
  }
  return out;
}

/** 全メンバーのグレードの履歴（メンバー id → 行）。グレード I の人を経費で持つ判定に使う。 */
async function loadGradesByMember(): Promise<Map<number, GradeChangeIn[]>> {
  const rows = await db
    .select({ memberId: schema.gradeChanges.memberId, effectiveOn: schema.gradeChanges.effectiveOn, grade: schema.gradeChanges.grade })
    .from(schema.gradeChanges);
  return groupByMember(rows);
}

/** 全メンバーの雇用区分の履歴（メンバー id → 行）。社員以外の人を経費で持つ判定に使う。 */
async function loadEmploymentByMember(): Promise<Map<number, EmploymentChangeIn[]>> {
  const rows = await db
    .select({ memberId: schema.employmentChanges.memberId, effectiveOn: schema.employmentChanges.effectiveOn, category: schema.employmentChanges.category })
    .from(schema.employmentChanges);
  return groupByMember(rows);
}

/** 全メンバーの手当の履歴（メンバー id → 行）。 */
async function loadAllowancesByMember(): Promise<Map<number, Allowance[]>> {
  const rows = await db
    .select({
      memberId: schema.memberAllowances.memberId,
      effectiveOn: schema.memberAllowances.effectiveOn,
      dcMonthly: schema.memberAllowances.dcMonthly,
      housingMonthly: schema.memberAllowances.housingMonthly,
      commuteMonthly: schema.memberAllowances.commuteMonthly,
    })
    .from(schema.memberAllowances);
  return groupByMember(rows);
}

/** 全メンバーの人ごとのツールの履歴（メンバー id → 行）。 */
async function loadToolsByMember(): Promise<Map<number, MemberTool[]>> {
  const rows = await db
    .select({
      memberId: schema.memberTools.memberId,
      name: schema.memberTools.name,
      effectiveOn: schema.memberTools.effectiveOn,
      monthlyAmount: schema.memberTools.monthlyAmount,
    })
    .from(schema.memberTools);
  return groupByMember(rows);
}

/**
 * 社員以外の人の費用（lib/pl/staff-pay.ts）を、その職制・期の社外支出の行にする。
 * 主な職制がこの職制のメンバー（アーカイブ済みも）のうち、雇用区分の行か単価の行があるものだけ読む（社員だけの職制では何も読まない）。
 */
async function loadStaffPayExpenses(shokuseiId: number, period: PeriodRow, today: string) {
  const months = periodMonths(period.startDate, period.endDate);
  const M = schema.members;
  const rows = await db
    .select({ id: M.id, hireDate: M.hireDate, archivedAt: M.archivedAt })
    .from(M)
    .where(
      and(
        eq(M.primaryShokuseiId, shokuseiId),
        or(
          sql`exists (select 1 from ${schema.employmentChanges} e where e.member_id = ${M.id})`,
          sql`exists (select 1 from ${schema.staffPays} p where p.member_id = ${M.id})`,
        ),
      ),
    );
  if (rows.length === 0) return { expenses: [], missingMemberIds: [] };
  const ids = rows.map((r) => r.id);
  const [employment, pays, logs] = await Promise.all([
    db
      .select({ memberId: schema.employmentChanges.memberId, effectiveOn: schema.employmentChanges.effectiveOn, category: schema.employmentChanges.category })
      .from(schema.employmentChanges)
      .where(inArray(schema.employmentChanges.memberId, ids)),
    db
      .select({ memberId: schema.staffPays.memberId, effectiveOn: schema.staffPays.effectiveOn, basis: schema.staffPays.basis, amount: schema.staffPays.amount })
      .from(schema.staffPays)
      .where(inArray(schema.staffPays.memberId, ids)),
    db
      .select({ memberId: schema.workLogs.memberId, companyId: schema.workLogs.companyId, weekStart: schema.workLogs.weekStart, hours: schema.workLogs.hours })
      .from(schema.workLogs)
      .where(
        and(
          inArray(schema.workLogs.memberId, ids),
          gte(schema.workLogs.weekStart, period.startDate),
          lte(schema.workLogs.weekStart, period.endDate),
          approvedLog,
        ),
      ),
  ]);
  const employmentOf = groupByMember(employment);
  const paysOf = groupByMember(pays);
  return staffPayExpenses({
    shokuseiId,
    months,
    today,
    members: rows.map((r) => ({
      id: r.id,
      hireDate: r.hireDate,
      archivedOn: r.archivedAt ? todayIso(r.archivedAt) : null,
      employment: employmentOf.get(r.id) ?? [],
      pays: paysOf.get(r.id) ?? [],
    })),
    logs: logs.map((l) => ({ ...l, hours: Number(l.hours) })),
  });
}

/** 職制インフラ（その職制の全行）。 */
export async function loadShokuseiTools(shokuseiId: number): Promise<(ShokuseiToolIn & { id: number })[]> {
  return db
    .select({
      id: schema.shokuseiTools.id,
      name: schema.shokuseiTools.name,
      effectiveOn: schema.shokuseiTools.effectiveOn,
      monthlyAmount: schema.shokuseiTools.monthlyAmount,
    })
    .from(schema.shokuseiTools)
    .where(eq(schema.shokuseiTools.shokuseiId, shokuseiId))
    .orderBy(asc(schema.shokuseiTools.name), asc(schema.shokuseiTools.effectiveOn));
}

/** 1 人あたりの費用（全行）。 */
export async function loadPerHeadCosts(): Promise<PerHeadCost[]> {
  return db
    .select({ name: schema.perHeadCosts.name, effectiveOn: schema.perHeadCosts.effectiveOn, monthlyAmount: schema.perHeadCosts.monthlyAmount })
    .from(schema.perHeadCosts);
}

/**
 * 時給の引き方（メンバー × ログの週の月曜）。勤務ルール・全メンバーの報酬・手当・人ごとのツール・グレード・雇用区分・1 人あたりの費用・期（法定福利費率）から作る。
 * 報酬が無い人・期に入らない週・勤務ルールの無い日は null（コストに入れず「時給なし」）。その週にグレード I か社員以外の人は経費で持つ人（EXPENSED）。
 * 人件費を数える所（PL・台帳・ホーム・プロジェクト）はすべてこれを使う。
 */
export async function loadWageLookup(): Promise<WageLookup> {
  const [rules, comps, periods, grades, employment, allowances, perHead, tools] = await Promise.all([
    loadWorkRules(),
    db
      .select({
        memberId: schema.compensationRecords.memberId,
        effectiveOn: schema.compensationRecords.effectiveOn,
        monthlySalary: schema.compensationRecords.monthlySalary,
      })
      .from(schema.compensationRecords),
    db.select({ startDate: schema.periods.startDate, endDate: schema.periods.endDate, welfarePct: schema.periods.welfarePct }).from(schema.periods),
    loadGradesByMember(),
    loadEmploymentByMember(),
    loadAllowancesByMember(),
    loadPerHeadCosts(),
    loadToolsByMember(),
  ]);
  const compensation = new Map<number, { effectiveOn: string; monthlySalary: number }[]>();
  for (const c of comps) {
    const list = compensation.get(c.memberId);
    if (list) list.push(c);
    else compensation.set(c.memberId, [c]);
  }
  return makeWageLookup({
    rules,
    compensation,
    grades,
    employment,
    allowances,
    perHead,
    tools,
    welfarePctOn: (weekStart) => {
      const p = periods.find((x) => x.startDate <= weekStart && weekStart <= x.endDate);
      return p ? Number(p.welfarePct) : null;
    },
  });
}

/**
 * 期の 6 か月それぞれの職制の人件費の素（主な職制がこの職制のメンバーの月収・手当と 1 人あたりの費用。lib/pl/payroll.ts）。
 * 法定福利費は含めない。報酬の付いた人がいなければ null。アーカイブした人もアーカイブした月までは数える。月末にグレード I か社員以外の人は数えない。
 */
export async function loadPayrollByMonth(shokuseiId: number, period: { startDate: string; endDate: string }): Promise<PayrollMonth[] | null> {
  const members = await db
    .select({
      id: schema.members.id,
      primaryShokuseiId: schema.members.primaryShokuseiId,
      hireDate: schema.members.hireDate,
      archivedAt: schema.members.archivedAt,
    })
    .from(schema.members)
    .where(and(eq(schema.members.primaryShokuseiId, shokuseiId), employeesOnly()));
  if (members.length === 0) return null;
  const comps = await db
    .select({
      memberId: schema.compensationRecords.memberId,
      effectiveOn: schema.compensationRecords.effectiveOn,
      monthlySalary: schema.compensationRecords.monthlySalary,
    })
    .from(schema.compensationRecords)
    .where(
      and(
        inArray(
          schema.compensationRecords.memberId,
          members.map((m) => m.id),
        ),
        lte(schema.compensationRecords.effectiveOn, period.endDate),
      ),
    );
  const [grades, employment, allowances, perHead, tools] = await Promise.all([
    loadGradesByMember(),
    loadEmploymentByMember(),
    loadAllowancesByMember(),
    loadPerHeadCosts(),
    loadToolsByMember(),
  ]);
  return monthlyPayroll({
    shokuseiId,
    months: periodMonths(period.startDate, period.endDate),
    perHead,
    members: members.map((m) => ({
      id: m.id,
      primaryShokuseiId: m.primaryShokuseiId,
      hireDate: m.hireDate,
      archivedOn: m.archivedAt ? todayIso(m.archivedAt) : null,
      compensation: comps.filter((c) => c.memberId === m.id),
      allowances: allowances.get(m.id) ?? [],
      tools: tools.get(m.id) ?? [],
      grades: grades.get(m.id) ?? [],
      employment: employment.get(m.id) ?? [],
    })),
  });
}

/**
 * 一人にかかっている金額（lib/pl/person-cost.ts）を、今日の時点でメンバーごとに出す。
 * 呼ぶ側で cost.viewPersonTotal（lib/talent/access の canViewPersonCost）を済ませた人の id だけを渡すこと（見られない人の月収を読まない）。
 * PL に入らないアカウント：入退社の社員台帳でそのメンバーにひも付いた人の、利用中（ACTIVE）のアカウントのうち、
 * 使っているサービスで、職制ハブのインフラ（hr_service_infra）に名前が 1 つも付いていないもの。
 */
export async function loadPersonCosts(memberIds: readonly number[], today: string = todayIso()): Promise<Map<number, PersonCost>> {
  const out = new Map<number, PersonCost>();
  if (memberIds.length === 0) return out;
  const ids = [...new Set(memberIds)];
  const A = schema.hrAccounts;
  const P = schema.hrPeople;
  const S = schema.hrServices;
  const [comps, allowances, tools, grades, employment, perHead, period, accounts] = await Promise.all([
    db
      .select({
        memberId: schema.compensationRecords.memberId,
        effectiveOn: schema.compensationRecords.effectiveOn,
        monthlySalary: schema.compensationRecords.monthlySalary,
        lastBonus: schema.compensationRecords.lastBonus,
      })
      .from(schema.compensationRecords)
      .where(inArray(schema.compensationRecords.memberId, ids)),
    loadAllowancesByMember(),
    loadToolsByMember(),
    loadGradesByMember(),
    loadEmploymentByMember(),
    loadPerHeadCosts(),
    db
      .select({ welfarePct: schema.periods.welfarePct })
      .from(schema.periods)
      .where(and(lte(schema.periods.startDate, today), gte(schema.periods.endDate, today)))
      .limit(1),
    db
      .select({ memberId: P.memberId, service: S.name, unitPrice: S.unitPrice })
      .from(A)
      .innerJoin(P, eq(P.id, A.personId))
      .innerJoin(S, eq(S.id, A.serviceId))
      .where(
        and(
          inArray(P.memberId, ids),
          eq(A.status, "ACTIVE"),
          eq(S.active, true),
          notExists(db.select({ one: sql`1` }).from(schema.hrServiceInfra).where(eq(schema.hrServiceInfra.serviceId, S.id))),
        ),
      ),
  ]);
  const welfarePct = period[0] ? Number(period[0].welfarePct) : null;
  const accountsBy = new Map<number, PersonCostAccountIn[]>();
  for (const a of accounts) {
    if (a.memberId === null) continue;
    const list = accountsBy.get(a.memberId);
    const row = { service: a.service, unitPrice: a.unitPrice };
    if (list) list.push(row);
    else accountsBy.set(a.memberId, [row]);
  }
  for (const id of ids) {
    out.set(
      id,
      personCost(
        {
          memberId: id,
          compensation: comps.filter((c) => c.memberId === id),
          allowances: allowances.get(id) ?? [],
          tools: tools.get(id) ?? [],
          grades: grades.get(id) ?? [],
          employment: employment.get(id) ?? [],
          nonPlAccounts: accountsBy.get(id) ?? [],
        },
        { today, welfarePct, perHead },
      ),
    );
  }
  return out;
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
 * 期初に決めた会社 × 職制の比率（その職制・その期の分）。行が無ければ null（未確定）。
 * 決めた日時・人は行のうちいちばん新しいもの（決めるときは職制の行をまとめて置き換えるので、どの行も同じ）。
 */
export async function loadCompanyRatios(shokuseiId: number, periodId: number): Promise<CompanyRatioSet | null> {
  const rows = await db
    .select()
    .from(schema.companyShokuseiRatios)
    .where(and(eq(schema.companyShokuseiRatios.shokuseiId, shokuseiId), eq(schema.companyShokuseiRatios.periodId, periodId)))
    .orderBy(asc(schema.companyShokuseiRatios.companyId));
  if (rows.length === 0) return null;
  const latest = rows.reduce((a, b) => (b.decidedAt > a.decidedAt ? b : a));
  return {
    decidedAt: latest.decidedAt.toISOString(),
    decidedBy: latest.decidedBy,
    rows: rows.map((r) => ({
      companyId: r.companyId,
      ratioPct: r.ratioPct === null ? null : Number(r.ratioPct),
      fixedAmount: r.fixedAmount,
    })),
  };
}

/** 職制の代行のプロジェクト（ステータス・アーカイブにかかわらず全部。数える月はプロジェクトの期間と率の履歴で決まる）。 */
export async function loadAgencyContracts(shokuseiId: number): Promise<(AgencyContractIn & { name: string })[]> {
  const rows = await db
    .select({
      projectId: schema.projects.id,
      name: schema.projects.name,
      companyId: schema.projects.companyId,
      basis: schema.projectAgency.basis,
      startDate: schema.projects.startDate,
      endDate: schema.projects.endDate,
    })
    .from(schema.projectAgency)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.projectAgency.projectId))
    .where(eq(schema.projects.shokuseiId, shokuseiId))
    .orderBy(asc(schema.projects.sortOrder), asc(schema.projects.id));
  if (rows.length === 0) return [];
  const rates = await db
    .select({
      projectId: schema.projectAgencyRates.projectId,
      memberId: schema.projectAgencyRates.memberId,
      effectiveOn: schema.projectAgencyRates.effectiveOn,
      ratePct: schema.projectAgencyRates.ratePct,
    })
    .from(schema.projectAgencyRates)
    .where(
      inArray(
        schema.projectAgencyRates.projectId,
        rows.map((r) => r.projectId),
      ),
    )
    .orderBy(asc(schema.projectAgencyRates.effectiveOn), asc(schema.projectAgencyRates.id));
  return rows.map((r) => {
    // 代行の会社はプロジェクトの会社。代行のあいだは空にできない（app/p/_lib/mutations.ts）。空なら壊れたデータとして止める
    if (r.companyId === null) throw new Error(`agency project ${r.projectId} has no company`);
    return {
      ...r,
      companyId: r.companyId,
      rates: rates.filter((x) => x.projectId === r.projectId).map((x) => ({ memberId: x.memberId, effectiveOn: x.effectiveOn, ratePct: Number(x.ratePct) })),
    };
  });
}

/** 会社 × 月の売上の実績（'YYYY-MM' をキーに）。 */
export async function loadCompanySalesActuals(companyIds: readonly number[], months: readonly string[]): Promise<Map<number, Map<string, number>>> {
  const out = new Map<number, Map<string, number>>();
  if (companyIds.length === 0 || months.length === 0) return out;
  const rows = await db
    .select({ companyId: schema.companySalesActuals.companyId, month: schema.companySalesActuals.month, amount: schema.companySalesActuals.amount })
    .from(schema.companySalesActuals)
    .where(
      and(
        inArray(schema.companySalesActuals.companyId, [...companyIds]),
        gte(schema.companySalesActuals.month, `${months[0]}-01`),
        lte(schema.companySalesActuals.month, `${months[months.length - 1]}-01`),
      ),
    );
  for (const r of rows) {
    const m = out.get(r.companyId) ?? new Map<string, number>();
    m.set(r.month.slice(0, 7), r.amount);
    out.set(r.companyId, m);
  }
  return out;
}

/**
 * 職制×期の代行（lib/pl/agency.ts）。代行のプロジェクトが無ければ null。
 * 月収は人件費の素（payroll）と同じ報酬の行（その日に効いている月収）。経費で持つ人（グレード I・社員以外）と報酬が無い人は null。
 */
export async function loadShokuseiAgency(
  shokuseiId: number,
  period: { startDate: string; endDate: string },
  companies: readonly CompanyIn[],
  today: string,
): Promise<AgencyResult | null> {
  const contracts = await loadAgencyContracts(shokuseiId);
  if (contracts.length === 0) return null;
  const months = periodMonths(period.startDate, period.endDate);
  const memberIds = [...new Set(contracts.flatMap((c) => c.rates.map((r) => r.memberId).filter((x): x is number => x !== null)))];
  const [actuals, comps, grades, employment] = await Promise.all([
    loadCompanySalesActuals([...new Set(contracts.map((c) => c.companyId))], months),
    memberIds.length > 0
      ? db
          .select({
            memberId: schema.compensationRecords.memberId,
            effectiveOn: schema.compensationRecords.effectiveOn,
            monthlySalary: schema.compensationRecords.monthlySalary,
          })
          .from(schema.compensationRecords)
          .where(inArray(schema.compensationRecords.memberId, memberIds))
      : Promise.resolve([]),
    memberIds.length > 0 ? loadGradesByMember() : Promise.resolve(new Map<number, GradeChangeIn[]>()),
    memberIds.length > 0 ? loadEmploymentByMember() : Promise.resolve(new Map<number, EmploymentChangeIn[]>()),
  ]);
  const compByMember = groupByMember(comps);
  return computeAgency({
    months,
    periodStart: period.startDate,
    today,
    contracts,
    sources: {
      salesActual: (companyId, month) => actuals.get(companyId)?.get(month) ?? null,
      salesBudget: (companyId) => companies.find((c) => c.id === companyId)?.salesBudget ?? 0,
      salaryOn: (memberId, date) => {
        if (isExpensedOn({ grades: grades.get(memberId) ?? [], employment: employment.get(memberId) ?? [] }, date)) return null;
        return salaryOn(compByMember.get(memberId) ?? [], date);
      },
    },
  });
}

/**
 * 代行売上の円を、合計の円（cost.viewTotal）を見られない人に伏せるか（app/pl/_lib/visibility.ts に渡す）。
 * 給与の負担（salary_share）の代行が、この職制にいちどでもあった（どの期でも）か、確定した目標に給与の負担が入っていれば true。
 * 期ごとに変えないのは、前年・通期計の列から別の期の給与の負担が見えないようにするため。
 */
export async function loadAgencyLaborDerived(shokuseiId: number): Promise<boolean> {
  const [project] = await db
    .select({ id: schema.projects.id })
    .from(schema.projectAgency)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.projectAgency.projectId))
    .where(and(eq(schema.projects.shokuseiId, shokuseiId), eq(schema.projectAgency.basis, "salary_share")))
    .limit(1);
  if (project) return true;
  const [plan] = await db
    .select({ id: schema.planSnapshots.id })
    .from(schema.planSnapshots)
    .where(and(eq(schema.planSnapshots.shokuseiId, shokuseiId), sql`${schema.planSnapshots.data} ->> 'agencySalaryShare' = 'true'`))
    .limit(1);
  return plan !== undefined;
}

/**
 * 職制×期の PL 入力を DB から集める。
 * - タスク：この職制が依頼元（プロジェクトの職制）か受け手のもの。検収済みは検収日が期内のもの、未検収はすべて（約束済み）
 * - ログ：この職制として書かれ、週が期内で、承認済みのもの
 * - 社外支出：この職制・この期のもの ＋ 職制インフラ（毎月。lib/pl/shokusei-tools.ts が月ごとの行にする）
 *   ＋ 主な職制がこの職制の社員以外の人の単価から出した社員以外の人件費（lib/pl/staff-pay.ts）
 * wageOf を渡さなければ loadWageLookup で読む（何職制も続けて出すときは 1 回読んで渡す）。
 */
export async function loadShokuseiPlInput(
  shokuseiId: number,
  periodId: number,
  options: { today?: string; wageOf?: WageLookup } = {},
): Promise<ShokuseiPlInput> {
  const period = await getPeriod(periodId);
  const today = options.today ?? todayIso();

  const [wageOf, payroll, companies, companyRatios, ratioRows, assignmentRows, taskRows, logRows, expenseRows, shokuseiTools, staffPay] = await Promise.all([
    options.wageOf ?? loadWageLookup(),
    loadPayrollByMonth(shokuseiId, period),
    loadCompanies(periodId),
    loadCompanyRatios(shokuseiId, periodId),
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
        requesterShokuseiId: requesterShokuseiSql,
        receiverShokuseiId: schema.tasks.receiverShokuseiId,
        companyId: schema.projects.companyId,
        orderAmount: schema.tasks.orderAmount,
        acceptedAt: schema.tasks.acceptedAt,
        dueDate: schema.tasks.dueDate,
        status: schema.tasks.status,
      })
      .from(schema.tasks)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.tasks.projectId))
      .leftJoin(parentTasks, eq(parentTasks.id, schema.tasks.parentTaskId))
      .where(
        and(
          or(sql`${requesterShokuseiSql} = ${shokuseiId}`, eq(schema.tasks.receiverShokuseiId, shokuseiId)),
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
        overtimeHours: schema.workLogs.overtimeHours,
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
    loadShokuseiTools(shokuseiId),
    loadStaffPayExpenses(shokuseiId, period, today),
  ]);

  const tasks: TaskIn[] = taskRows.map(({ status, ...t }) => ({ ...t, canceled: status === "canceled" }));
  const agency = await loadShokuseiAgency(shokuseiId, period, companies, today);

  return {
    shokuseiId,
    wageOf,
    basis: {
      kind: period.budgetBasis,
      salaryByMonth: payroll ? payroll.map((p) => p.salary) : null,
      allowanceByMonth: payroll ? payroll.map((p) => p.allowance) : undefined,
      unwelfaredByMonth: payroll ? payroll.map((p) => p.unwelfared) : undefined,
      welfarePct: Number(period.welfarePct),
      laborSharePct: Number(period.laborSharePct),
    },
    companyRatios,
    ...(agency ? { agency } : {}),
    companies,
    ratios: ratioRows.map((r) => ({
      businessType: r.businessType,
      ratioPct: Number(r.ratioPct),
      mediaPct: Number(r.mediaPct),
    })),
    assignments: assignmentRows.map((a) => ({ companyId: a.companyId, startMonth: a.startMonth, endMonth: a.endMonth })),
    tasks,
    logs: logRows.map((l) => ({ ...l, hours: Number(l.hours), overtimeHours: Number(l.overtimeHours) })),
    expenses: expenseRows.map((e) => ({
      shokuseiId: e.shokuseiId,
      companyId: e.companyId,
      kind: e.kind,
      status: e.status,
      amount: e.amount,
      spentOn: e.spentOn,
    })).concat(shokuseiToolExpenses({ shokuseiId, months: periodMonths(period.startDate, period.endDate), tools: shokuseiTools, today }), staffPay.expenses),
    missingStaffPayMemberIds: staffPay.missingMemberIds,
    today,
    asOfWeekStart: mondayOf(today),
    periodEnd: period.endDate,
  };
}

/** 未承認の時間と、承認されたら増える人件費（実績には入れない）。missingWage は時給が引けないログがあるか。 */
export type Unapproved = { hours: number; laborCost: number; missingWage: boolean };

/** 職制×期の未承認ログ（その職制として書かれ、週が期内のもの）。 */
export async function getShokuseiUnapproved(shokuseiId: number, periodId: number, wageOf?: WageLookup): Promise<Unapproved> {
  const period = await getPeriod(periodId);
  const [wages, rows] = await Promise.all([
    wageOf ?? loadWageLookup(),
    db
      .select({
        memberId: schema.workLogs.memberId,
        shokuseiId: schema.workLogs.shokuseiId,
        companyId: schema.workLogs.companyId,
        weekStart: schema.workLogs.weekStart,
        hours: schema.workLogs.hours,
        overtimeHours: schema.workLogs.overtimeHours,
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
  const logs = rows.map((l) => ({ ...l, hours: Number(l.hours), overtimeHours: Number(l.overtimeHours) }));
  const labor = laborCost(logs, shokuseiId, wages);
  return { hours: logHours(logs, shokuseiId), laborCost: labor.cost, missingWage: labor.missingWage };
}

/** 職制×期の PL・会社別内訳・財布（実績は承認済みログのみ）＋ 未承認の時間。 */
export async function getShokuseiPl(
  shokuseiId: number,
  periodId: number,
  options: { today?: string; wageOf?: WageLookup } = {},
): Promise<ShokuseiPlResult & { unapproved: Unapproved; input: ShokuseiPlInput }> {
  const wageOf = options.wageOf ?? (await loadWageLookup());
  const [input, unapproved] = await Promise.all([
    loadShokuseiPlInput(shokuseiId, periodId, { ...options, wageOf }),
    getShokuseiUnapproved(shokuseiId, periodId, wageOf),
  ]);
  return { ...computeShokuseiPl(input), unapproved, input };
}

/** 開始日がその日の期。無ければ null。 */
async function periodStartingOn(startDate: string): Promise<PeriodRow | null> {
  const [p] = await db.select().from(schema.periods).where(eq(schema.periods.startDate, startDate));
  return p ?? null;
}

/** 期の月別の実績（承認済みのログだけ）。6 か月でない期なら null（数字を作らない）。 */
async function monthlyActualOf(shokuseiId: number, period: PeriodRow, wageOf: WageLookup): Promise<PlResult[] | null> {
  const months = periodMonths(period.startDate, period.endDate);
  if (months.length !== PERIOD_MONTHS) return null;
  const input = await loadShokuseiPlInput(shokuseiId, period.id, { today: period.endDate, wageOf });
  return monthlyActual(input, computeShokuseiPl(input), months);
}

async function planOf(shokuseiId: number, periodId: number) {
  const [row] = await db
    .select({ data: schema.planSnapshots.data })
    .from(schema.planSnapshots)
    .where(and(eq(schema.planSnapshots.shokuseiId, shokuseiId), eq(schema.planSnapshots.periodId, periodId)));
  return row ? parsePlanSnapshot(row.data) : null;
}

export type MonthlyRow = { month: string; plan: PlPlanResult | null; actual: PlResult; lastYear: PlResult | null };
export type MonthlyTotal = { plan: PlPlanResult | null; actual: PlResult; lastYear: PlResult | null };

export type ShokuseiMonthly = {
  rows: MonthlyRow[];
  /** この期（上期 or 下期）の計。 */
  half: MonthlyTotal & { label: "上期" | "下期" };
  /** 通期（4〜3 月）の計。もう片方の半期の期が無ければ null。 */
  fullYear: (MonthlyTotal & { otherHalf: PeriodRow }) | null;
  /** 計画に月別が無い（月別を持たない古い確定）。 */
  planWithoutMonths: boolean;
};

/**
 * 職制×期の月別 PL：月ごとの計画・実績・前年（前年の同じ月の実績）、半期計、通期計。
 * result は getShokuseiPl の結果（同じ期・同じ職制）。期が 6 か月でなければ null。
 */
export async function getShokuseiMonthly(
  shokuseiId: number,
  period: PeriodRow,
  result: ShokuseiPlResult & { input: ShokuseiPlInput },
): Promise<ShokuseiMonthly | null> {
  const months = periodMonths(period.startDate, period.endDate);
  if (months.length !== PERIOD_MONTHS) return null;
  const actual = monthlyActual(result.input, result, months);
  const halfLabel = halfOf(months[0]);
  const otherStart = `${shiftMonth(months[0], halfLabel === "下期" ? -6 : 6)}-01`;

  const [plan, lastYearPeriod, otherPeriod] = await Promise.all([
    planOf(shokuseiId, period.id),
    periodStartingOn(`${shiftMonth(months[0], -12)}-01`),
    periodStartingOn(otherStart),
  ]);
  const otherLastYearPeriod = otherPeriod ? await periodStartingOn(`${shiftMonth(otherStart.slice(0, 7), -12)}-01`) : null;

  const wageOf = result.input.wageOf;
  const [lastYear, otherActual, otherPlan, otherLastYear] = await Promise.all([
    lastYearPeriod ? monthlyActualOf(shokuseiId, lastYearPeriod, wageOf) : null,
    otherPeriod ? monthlyActualOf(shokuseiId, otherPeriod, wageOf) : null,
    otherPeriod ? planOf(shokuseiId, otherPeriod.id) : null,
    otherLastYearPeriod ? monthlyActualOf(shokuseiId, otherLastYearPeriod, wageOf) : null,
  ]);

  const planMonths = plan?.byMonth ?? null;
  const rows: MonthlyRow[] = months.map((month, i) => {
    const pm = planMonths?.find((m) => m.month === month);
    return { month, plan: pm ? planPl(pm.lines) : null, actual: actual[i], lastYear: lastYear ? lastYear[i] : null };
  });
  const half: MonthlyTotal & { label: "上期" | "下期" } = {
    label: halfLabel,
    plan: plan ? planPl(plan.lines) : null,
    actual: sumPl(actual),
    lastYear: lastYear ? sumPl(lastYear) : null,
  };
  const fullYear =
    otherPeriod && otherActual
      ? {
          otherHalf: otherPeriod,
          plan: plan && otherPlan ? sumPlanPl([plan.lines, otherPlan.lines]) : null,
          actual: sumPl([...actual, ...otherActual]),
          lastYear: lastYear && otherLastYear ? sumPl([...lastYear, ...otherLastYear]) : null,
        }
      : null;
  return { rows, half, fullYear, planWithoutMonths: plan !== null && plan.byMonth === null };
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
async function loadLedger(memberId: number, period: PeriodRow, wageOf: WageLookup): Promise<Ledger> {
  const logRows = await db
    .select({
      weekStart: schema.workLogs.weekStart,
      shokuseiId: schema.workLogs.shokuseiId,
      companyId: schema.workLogs.companyId,
      projectId: schema.workLogs.projectId,
      taskId: schema.workLogs.taskId,
      hours: schema.workLogs.hours,
      overtimeHours: schema.workLogs.overtimeHours,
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
  const [projects, companies, shokusei] = await Promise.all([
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
  ]);

  return buildLedger({
    logs: logRows.map((l) => ({
      memberId,
      weekStart: l.weekStart,
      shokuseiId: l.shokuseiId,
      companyId: l.companyId,
      projectId: l.projectId,
      taskId: l.taskId,
      hours: Number(l.hours),
      overtimeHours: Number(l.overtimeHours),
      approved: l.approvedAt !== null,
    })),
    tasks,
    projects,
    companies,
    shokusei,
    wageOf,
  });
}

export type MemberLedger = {
  ledger: Ledger;
  /** 前の期と比べた同じ種類のタスクの時間。前の期のデータが無ければ空。 */
  comparison: ReturnType<typeof sameKindComparison>;
};

/** メンバー×期の台帳。呼ぶ側で assertCan(actor, "ledger.view", memberRef) を済ませること。 */
export async function getMemberLedger(memberId: number, periodId: number): Promise<MemberLedger> {
  const [period, wageOf] = await Promise.all([getPeriod(periodId), loadWageLookup()]);
  const ledger = await loadLedger(memberId, period, wageOf);
  const prev = await getPreviousPeriod(period);
  if (!prev) return { ledger, comparison: [] };
  const prevLedger = await loadLedger(memberId, prev, wageOf);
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
  const wageOf = await loadWageLookup();
  for (const s of list) {
    const result = await getShokuseiPl(s.id, periodId, { ...options, wageOf });
    out.push({ shokuseiId: s.id, pl: result.byCompany.find((c) => c.companyId === companyId) ?? null });
  }
  return out;
}

/** PL の社内売上・社内外注の明細 1 行（このオーダーがどの案件の、誰から誰への依頼か）。 */
export type OrderLine = {
  taskId: number;
  title: string;
  projectId: number;
  projectName: string;
  companyId: number | null;
  requesterShokuseiId: number;
  receiverShokuseiId: number;
  /** 受けたオーダーの一部を頼み直したもの（2 次受けからの再依頼など）。 */
  isReorder: boolean;
  amount: number | null;
  acceptedAt: string | null;
  dueDate: string | null;
};

/**
 * 職制×期の社内オーダー（受けた・頼んだ）。検収済みは検収日が期内のもの（PL の実績）、
 * 未検収は中止していないもの（財布の約束済み）。金額の合計は computeShokuseiPl と同じ範囲になる。
 */
export async function getOrderLines(shokuseiId: number, periodId: number): Promise<OrderLine[]> {
  const period = await getPeriod(periodId);
  const rows = await db
    .select({
      taskId: schema.tasks.id,
      title: schema.tasks.title,
      projectId: schema.projects.id,
      projectName: schema.projects.name,
      companyId: schema.projects.companyId,
      requesterShokuseiId: requesterShokuseiSql,
      receiverShokuseiId: schema.tasks.receiverShokuseiId,
      parentTaskId: schema.tasks.parentTaskId,
      amount: schema.tasks.orderAmount,
      acceptedAt: schema.tasks.acceptedAt,
      dueDate: schema.tasks.dueDate,
    })
    .from(schema.tasks)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.tasks.projectId))
    .leftJoin(parentTasks, eq(parentTasks.id, schema.tasks.parentTaskId))
    .where(
      and(
        isNotNull(schema.tasks.receiverShokuseiId),
        sql`${schema.tasks.receiverShokuseiId} <> ${requesterShokuseiSql}`,
        or(sql`${requesterShokuseiSql} = ${shokuseiId}`, eq(schema.tasks.receiverShokuseiId, shokuseiId)),
        or(
          and(gte(schema.tasks.acceptedAt, period.startDate), lte(schema.tasks.acceptedAt, period.endDate)),
          and(isNull(schema.tasks.acceptedAt), sql`${schema.tasks.status} <> 'canceled'`),
        ),
      ),
    )
    .orderBy(asc(schema.tasks.acceptedAt), asc(schema.tasks.dueDate), asc(schema.tasks.id));
  return rows.map(({ parentTaskId, receiverShokuseiId, ...r }) => ({
    ...r,
    receiverShokuseiId: receiverShokuseiId!,
    isReorder: parentTaskId !== null,
  }));
}
