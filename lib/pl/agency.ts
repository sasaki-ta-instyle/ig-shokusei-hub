/**
 * 代行売上（純関数。docs/spec.md §4）。経理・労務がグループ会社の業務を代行する、人事の人がメビウス・イルムスの業務に関わる、
 * の対価を、職制の収入の 1 行「代行売上」として毎月出す。予算・社内売上とは別の行で、予算の元には入れない。
 *
 * 1 つの代行（プロジェクト）＝ 会社 1 つ ＋ 数え方 ＋ 率の履歴。数える月はプロジェクトの開始日〜終了日にかかる月（空は区切りなし）。
 * 率はその月の月末時点で効いている行（適用日ごと。やめるときは 0 の行）。率の行が無い月は数えない。
 *
 *   sales_pct    実績 = その月の会社の売上の実績 × 率（円未満四捨五入）。実績が入っていない月は 0 円で、
 *                       終わった月（今日の月より前）なら「未入力の月」として返す
 *                目標 = 会社の期の売上予算を 6 か月に均等に割った額 × その月の率
 *   salary_share 実績 = メンバーごとに、その月の月末時点の月収 × 負担の率（円未満四捨五入）の合計。今日の月までの月だけ数える
 *                       （職制インフラの「使った」と同じ区切り）。月収は人件費の素（payroll.ts）と同じ報酬の行で、手当・法定福利費は入れない
 *                       （負担してもらうのは給料のため）。報酬が無い・経費で持つ人（グレード I・社員以外）は 0 円で「月収なし」として返す
 *                目標 = 期の開始日の月収 × その月の負担の率
 */
import { allocate, monthEnd, monthStart } from "./months";
import type { AgencyBasis } from "@/db/schema";

export type { AgencyBasis } from "@/db/schema";

/** 率の 1 行。sales_pct は memberId = null、salary_share はメンバーごと。 */
export type AgencyRateIn = { memberId: number | null; effectiveOn: string; ratePct: number };

export type AgencyContractIn = {
  projectId: number;
  companyId: number;
  basis: AgencyBasis;
  /** プロジェクトの開始日・終了日（null は区切りなし）。 */
  startDate: string | null;
  endDate: string | null;
  rates: readonly AgencyRateIn[];
};

export type AgencySources = {
  /** 会社のその月（'YYYY-MM'）の売上の実績。入っていなければ null。 */
  salesActual: (companyId: number, month: string) => number | null;
  /** 会社のその期の売上予算（未登録は 0）。 */
  salesBudget: (companyId: number) => number;
  /** メンバーのその日に効いている月収。報酬が無い・経費で持つ人は null。 */
  salaryOn: (memberId: number, date: string) => number | null;
};

export type AgencyContractResult = {
  projectId: number;
  companyId: number;
  basis: AgencyBasis;
  /** 期の月ごとの実績・目標（円）。 */
  actualByMonth: number[];
  planByMonth: number[];
  /** sales_pct：数える月なのに売上の実績が入っていない、終わった月。 */
  missingActualMonths: string[];
  /** salary_share：数える月なのに月収が出ない人と月。 */
  missingSalary: { memberId: number; month: string }[];
  /** salary_share の負担するメンバー（率の行がある人）。 */
  memberIds: number[];
};

export type AgencyResult = {
  months: string[];
  contracts: AgencyContractResult[];
  /** 月ごとの数え方別の合計。 */
  actualByMonth: { salesPct: number; salaryShare: number }[];
  planByMonth: { salesPct: number; salaryShare: number }[];
  /** 目標に給与の負担（salary_share）が入っているか（この期に数える月がある契約がある）。円を伏せる判定に使う。 */
  planHasSalaryShare: boolean;
};

/** その日に効いている率（同じ相手の行のうち、適用日がその日以前で最も新しいもの）。無ければ null。 */
export function agencyRateOn(rates: readonly AgencyRateIn[], memberId: number | null, date: string): number | null {
  let cur: AgencyRateIn | null = null;
  for (const r of rates) {
    if (r.memberId !== memberId || r.effectiveOn > date) continue;
    if (cur === null || r.effectiveOn > cur.effectiveOn) cur = r;
  }
  if (cur === null) return null;
  if (!(cur.ratePct >= 0 && cur.ratePct <= 100)) throw new Error(`agency: invalid rate ${cur.ratePct}`);
  return cur.ratePct;
}

/** その月がプロジェクトの期間にかかるか（開始日・終了日の null は区切りなし）。 */
export function agencyMonthActive(c: Pick<AgencyContractIn, "startDate" | "endDate">, month: string): boolean {
  return (c.startDate === null || c.startDate <= monthEnd(month)) && (c.endDate === null || c.endDate >= monthStart(month));
}

const yenOf = (amount: number, pct: number) => Math.round((amount * pct) / 100);

/** salary_share の負担するメンバー（率の行の順、重なりなし）。 */
function shareMembers(c: AgencyContractIn): number[] {
  const out: number[] = [];
  for (const r of c.rates) if (r.memberId !== null && !out.includes(r.memberId)) out.push(r.memberId);
  return out;
}

export function computeAgencyContract(
  c: AgencyContractIn,
  input: { months: readonly string[]; periodStart: string; today: string; sources: AgencySources },
): AgencyContractResult {
  const { months, sources } = input;
  const thisMonth = input.today.slice(0, 7);
  const actualByMonth = months.map(() => 0);
  const planByMonth = months.map(() => 0);
  const missingActualMonths: string[] = [];
  const missingSalary: { memberId: number; month: string }[] = [];
  const memberIds = c.basis === "salary_share" ? shareMembers(c) : [];

  if (c.basis === "sales_pct") {
    if (c.rates.some((r) => r.memberId !== null)) throw new Error(`agency ${c.projectId}: sales_pct has member rates`);
    const budgetByMonth = allocate(sources.salesBudget(c.companyId), months.map(() => 1));
    months.forEach((month, i) => {
      if (!agencyMonthActive(c, month)) return;
      const pct = agencyRateOn(c.rates, null, monthEnd(month));
      if (pct === null) return;
      planByMonth[i] = yenOf(budgetByMonth[i], pct);
      const sales = sources.salesActual(c.companyId, month);
      if (sales === null) {
        if (month < thisMonth) missingActualMonths.push(month);
        return;
      }
      actualByMonth[i] = yenOf(sales, pct);
    });
  } else {
    if (c.rates.some((r) => r.memberId === null)) throw new Error(`agency ${c.projectId}: salary_share has a rate without member`);
    months.forEach((month, i) => {
      if (!agencyMonthActive(c, month)) return;
      for (const memberId of memberIds) {
        const pct = agencyRateOn(c.rates, memberId, monthEnd(month));
        if (pct === null) continue;
        const planSalary = sources.salaryOn(memberId, input.periodStart);
        if (planSalary !== null) planByMonth[i] += yenOf(planSalary, pct);
        if (month > thisMonth) continue;
        const salary = sources.salaryOn(memberId, monthEnd(month));
        if (salary === null) {
          if (pct > 0) missingSalary.push({ memberId, month });
          continue;
        }
        actualByMonth[i] += yenOf(salary, pct);
      }
    });
  }
  return { projectId: c.projectId, companyId: c.companyId, basis: c.basis, actualByMonth, planByMonth, missingActualMonths, missingSalary, memberIds };
}

/** 職制の代行（期の月ごと）。contracts はその職制の代行のプロジェクト。 */
export function computeAgency(input: {
  months: readonly string[];
  periodStart: string;
  today: string;
  contracts: readonly AgencyContractIn[];
  sources: AgencySources;
}): AgencyResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.today)) throw new Error(`computeAgency: invalid today ${input.today}`);
  const contracts = input.contracts.map((c) => computeAgencyContract(c, input));
  const byMonth = (pick: (r: AgencyContractResult) => number[]) =>
    input.months.map((_, i) => {
      const out = { salesPct: 0, salaryShare: 0 };
      for (const r of contracts) {
        if (r.basis === "sales_pct") out.salesPct += pick(r)[i];
        else out.salaryShare += pick(r)[i];
      }
      return out;
    });
  return {
    months: [...input.months],
    contracts,
    actualByMonth: byMonth((r) => r.actualByMonth),
    planByMonth: byMonth((r) => r.planByMonth),
    planHasSalaryShare: input.contracts.some(
      (c) => c.basis === "salary_share" && input.months.some((m) => agencyMonthActive(c, m) && c.rates.some((r) => r.effectiveOn <= monthEnd(m))),
    ),
  };
}

/** 代行なし（契約のない職制）。 */
export function noAgency(months: readonly string[]): AgencyResult {
  return {
    months: [...months],
    contracts: [],
    actualByMonth: months.map(() => ({ salesPct: 0, salaryShare: 0 })),
    planByMonth: months.map(() => ({ salesPct: 0, salaryShare: 0 })),
    planHasSalaryShare: false,
  };
}

const monthTotal = (m: { salesPct: number; salaryShare: number }) => m.salesPct + m.salaryShare;

/** 期の実績の合計。 */
export function agencyActualTotal(a: AgencyResult): number {
  return a.actualByMonth.reduce((s, m) => s + monthTotal(m), 0);
}

/** 期の目標の合計。 */
export function agencyPlanTotal(a: AgencyResult): number {
  return a.planByMonth.reduce((s, m) => s + monthTotal(m), 0);
}

/** 月ごとの実績・目標（数え方を足したもの）。 */
export function agencyMonthly(a: AgencyResult, kind: "actual" | "plan"): number[] {
  return (kind === "actual" ? a.actualByMonth : a.planByMonth).map(monthTotal);
}

/** 会社ごとの実績の合計（会社別の内訳に使う）。 */
export function agencyActualByCompany(a: AgencyResult): Map<number, number> {
  const out = new Map<number, number>();
  for (const c of a.contracts) out.set(c.companyId, (out.get(c.companyId) ?? 0) + c.actualByMonth.reduce((s, v) => s + v, 0));
  return out;
}
