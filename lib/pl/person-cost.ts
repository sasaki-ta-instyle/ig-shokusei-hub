/**
 * 一人にかかっている金額（純関数）。今日の時点の月額と、その 12 か月分（年）。職制長と管理者が見る（lib/authz の cost.viewPersonTotal）。
 *
 * - salary：今日効いている月収（compensation_records）。今日の時点でグレード I（月収を明かさない社長）か雇用区分が社員以外の人は 0（missing に理由）
 * - allowance：手当のうち家賃補助 ＋ 交通費（法定福利費を掛ける分）
 * - welfare：法定福利費 =（salary ＋ allowance）× 今日を含む期の法定福利費率。円は月ごとに四捨五入（laborBudget と同じ式）
 * - personalTools：個人のツール（member_tools）の合計
 * - otherFixed：確定拠出 ＋ 1 人あたりの費用（共通のツール）の合計
 * - nonPlAccounts：職制ハブのインフラにひも付いていないサービス（SmartHR・ジンジャーなど）の利用中のアカウント。
 *   サービスの「1 アカウントあたりの月額」（年払いは 12 で割った額で入っている）をアカウントごとに足す。月額が未登録なら 0 で数え missing に出す。
 *   人数によらない月額（fixed_price）は一人に割り振れないので入れない
 * - 年：月額の各項目 × 12 に、ボーナス（直近 1 年に支給した前回ボーナス。報酬の行の適用日が今日から 1 年以内。その日にグレード I の行は除く）を足す。
 *   ボーナスにも同じ率で法定福利費を掛ける（年の welfare に足す）
 */
import { addDays } from "../dates";
import { isPayUndisclosed } from "../talent/grades";
import {
  allowanceOn,
  employmentOn,
  isNonEmployee,
  gradeOn,
  perHeadTotalOn,
  salaryOn,
  type Allowance,
  type EmploymentChangeIn,
  type GradeChangeIn,
  type MemberTool,
  type PerHeadCost,
} from "./wage";

export type PersonCostAccountIn = { service: string; unitPrice: number | null };

export type PersonCostIn = {
  memberId: number;
  compensation: readonly { effectiveOn: string; monthlySalary: number; lastBonus: number | null }[];
  allowances: readonly Allowance[];
  tools: readonly MemberTool[];
  grades: readonly GradeChangeIn[];
  employment: readonly EmploymentChangeIn[];
  /** 利用中のアカウントのうち、職制ハブのインフラにひも付いていない（使っている）サービスの分。1 アカウント 1 行。 */
  nonPlAccounts: readonly PersonCostAccountIn[];
};

export type PersonCostMonthly = {
  salary: number;
  allowance: number;
  welfare: number;
  personalTools: number;
  otherFixed: number;
  nonPlAccounts: number;
  total: number;
};

export type PersonCostAnnual = PersonCostMonthly & {
  /** 直近 1 年に支給したボーナス。 */
  bonus: number;
};

export type PersonCost = {
  memberId: number;
  monthly: PersonCostMonthly;
  annual: PersonCostAnnual;
  /** PL に入らないアカウントのサービスごとの月額（サービス名の順）。 */
  nonPlAccountLines: { service: string; count: number; monthly: number }[];
  /** 数に入っていないもの・0 で数えたものの理由（画面にそのまま出す）。 */
  missing: string[];
};

const isYen = (v: number) => Number.isInteger(v) && v >= 0;

/** 1 年前の翌日（today を含む直近 1 年の始まり）。 */
function yearAgo(today: string): string {
  const y = Number(today.slice(0, 4)) - 1;
  const md = today.slice(5);
  // 2/29 は前年に無いので 3/1 から
  const start = md === "02-29" ? `${y}-03-01` : `${y}-${md}`;
  return addDays(start, md === "02-29" ? 0 : 1);
}

export function personCost(input: PersonCostIn, ctx: { today: string; welfarePct: number | null; perHead: readonly PerHeadCost[] }): PersonCost {
  const { today } = ctx;
  const missing: string[] = [];
  if (ctx.welfarePct !== null && (!Number.isFinite(ctx.welfarePct) || ctx.welfarePct < 0 || ctx.welfarePct > 100)) {
    throw new Error(`personCost: invalid welfarePct ${ctx.welfarePct}`);
  }

  // 月収
  let salary = 0;
  const payUndisclosed = isPayUndisclosed(gradeOn(input.grades, today));
  const nonEmployee = isNonEmployee(employmentOn(input.employment, today));
  if (payUndisclosed) missing.push("グレード I のため月収は入っていません");
  else if (nonEmployee) missing.push("社員以外（アルバイト・派遣・業務委託）のため月収は入っていません");
  else {
    const s = salaryOn(input.compensation, today);
    if (s === null) missing.push("月収が未登録です");
    else {
      if (!isYen(s)) throw new Error(`personCost: invalid monthlySalary ${s} (member ${input.memberId})`);
      salary = s;
    }
  }

  const a = allowanceOn(input.allowances, today);
  const allowance = a ? a.housingMonthly + a.commuteMonthly : 0;
  const personalTools = perHeadTotalOn(input.tools, today);
  const otherFixed = (a ? a.dcMonthly : 0) + perHeadTotalOn(ctx.perHead, today);

  const pct = ctx.welfarePct ?? 0;
  if (ctx.welfarePct === null) missing.push("今日を含む期が無いため法定福利費は入っていません");
  const welfare = Math.round(((salary + allowance) * pct) / 100);

  // PL に入らないアカウント
  const byService = new Map<string, { count: number; monthly: number; unpriced: boolean }>();
  for (const acc of input.nonPlAccounts) {
    if (acc.unitPrice !== null && !isYen(acc.unitPrice)) throw new Error(`personCost: invalid unitPrice ${acc.unitPrice} (${acc.service})`);
    const cur = byService.get(acc.service) ?? { count: 0, monthly: 0, unpriced: false };
    cur.count += 1;
    if (acc.unitPrice === null) cur.unpriced = true;
    else cur.monthly += acc.unitPrice;
    byService.set(acc.service, cur);
  }
  const nonPlAccountLines = [...byService.entries()]
    .sort(([x], [y]) => x.localeCompare(y, "ja"))
    .map(([service, v]) => {
      if (v.unpriced) missing.push(`「${service}」の 1 アカウントあたりの月額が未登録です（0 円で数えています）`);
      return { service, count: v.count, monthly: v.monthly };
    });
  const nonPlAccounts = nonPlAccountLines.reduce((s, l) => s + l.monthly, 0);

  const monthly: PersonCostMonthly = {
    salary,
    allowance,
    welfare,
    personalTools,
    otherFixed,
    nonPlAccounts,
    total: salary + allowance + welfare + personalTools + otherFixed + nonPlAccounts,
  };

  // ボーナス（直近 1 年。その日にグレード I の行は除く）
  const from = yearAgo(today);
  let bonus = 0;
  for (const c of input.compensation) {
    if (c.lastBonus === null || c.effectiveOn < from || c.effectiveOn > today) continue;
    if (isPayUndisclosed(gradeOn(input.grades, c.effectiveOn))) continue;
    if (!isYen(c.lastBonus)) throw new Error(`personCost: invalid lastBonus ${c.lastBonus} (member ${input.memberId})`);
    bonus += c.lastBonus;
  }
  const bonusWelfare = Math.round((bonus * pct) / 100);

  const annual: PersonCostAnnual = {
    salary: salary * 12,
    allowance: allowance * 12,
    bonus,
    welfare: welfare * 12 + bonusWelfare,
    personalTools: personalTools * 12,
    otherFixed: otherFixed * 12,
    nonPlAccounts: nonPlAccounts * 12,
    total: monthly.total * 12 + bonus + bonusWelfare,
  };

  return { memberId: input.memberId, monthly, annual, nonPlAccountLines, missing };
}

/** 表の合計行。 */
export function sumPersonCosts(rows: readonly PersonCost[]): { monthly: PersonCostMonthly; annual: PersonCostAnnual } {
  const zeroM: PersonCostMonthly = { salary: 0, allowance: 0, welfare: 0, personalTools: 0, otherFixed: 0, nonPlAccounts: 0, total: 0 };
  const monthly = { ...zeroM };
  const annual: PersonCostAnnual = { ...zeroM, bonus: 0 };
  for (const r of rows) {
    for (const k of Object.keys(zeroM) as (keyof PersonCostMonthly)[]) {
      monthly[k] += r.monthly[k];
      annual[k] += r.annual[k];
    }
    annual.bonus += r.annual.bonus;
  }
  return { monthly, annual };
}
