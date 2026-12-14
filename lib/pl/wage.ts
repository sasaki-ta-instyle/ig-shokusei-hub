/**
 * 実際の給与から出す時給と、ログ 1 行のコスト（純関数）。
 *
 * - 勤務ルール（work_rules）は適用日ごとの行。その日に効いているのは effective_on ≤ 日付で最も新しい行
 * - 1 日の所定時間 = 終業 − 始業 − 休憩
 * - 月平均所定労働時間 = 年度（4〜3 月）の営業日 × 1 日の所定時間 ÷ 12
 *   営業日 = 土日・祝日・年末年始休暇（yearEndFrom〜yearEndTo の平日）を除き、夏期休暇の日数を引いた日数
 * - 時給 = 月収（固定残業手当込み）÷（月平均所定労働時間 ＋ 固定残業時間 × 割増）
 * - ログのコスト = {（時間 − うち残業）× 時給 ＋ うち残業 × 時給 × 割増}×（1 ＋ 法定福利費率）。円は四捨五入
 * - 報酬・ルール・期が引けない人は時給なし（null）。0 円にはしない
 */
import { JP_HOLIDAYS } from "../holidays-data";
import { addDays, isIsoDate, parseIsoDate } from "../dates";

export type WorkRule = {
  effectiveOn: string;
  /** 'HH:MM'。 */
  startTime: string;
  endTime: string;
  breakMinutes: number;
  fixedOvertimeHours: number;
  overtimePremium: number;
  /** 夏期休暇の日数（平日に取る前提で営業日から引く）。 */
  summerLeaveDays: number;
  /** 年末年始休暇 'MM-DD'（終わりを含む。年をまたぐ）。 */
  yearEndFrom: string;
  yearEndTo: string;
};

/** 1 時間あたりのコストの素。 */
export type Wage = {
  /** 給与ベースの時給（円、小数のまま）。 */
  hourly: number;
  /** 残業の割増（1.25 など）。 */
  overtimePremium: number;
  /** 法定福利費率（15 → 0.15 ではなく 15 のまま％で持つ）。 */
  welfarePct: number;
};

/** メンバー × 週の月曜 → 時給。引けなければ null（コストに入れず「時給なし」）。 */
export type WageLookup = (memberId: number, weekStart: string) => Wage | null;

function minutesOf(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`wage: invalid time ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 1 日の所定時間（時間）。 */
export function dailyScheduledHours(rule: WorkRule): number {
  const minutes = minutesOf(rule.endTime) - minutesOf(rule.startTime) - rule.breakMinutes;
  if (minutes <= 0) throw new Error(`wage: 所定時間が 0 以下です（${rule.effectiveOn}）`);
  return minutes / 60;
}

/** date（含む）に効いている勤務ルール。無ければ null。 */
export function ruleOn(rules: readonly WorkRule[], date: string): WorkRule | null {
  let current: WorkRule | null = null;
  for (const r of rules) {
    if (r.effectiveOn <= date && (current === null || r.effectiveOn > current.effectiveOn)) current = r;
  }
  return current;
}

/** 祝日データがある年（この範囲外の年度は営業日を数えられない）。 */
const HOLIDAY_YEARS = new Set(Object.keys(JP_HOLIDAYS).map((d) => Number(d.slice(0, 4))));

const MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/** 'MM-DD' が年末年始休暇（from〜to、年をまたぐなら 2 つの区間）に入るか。 */
function inYearEnd(monthDay: string, from: string, to: string): boolean {
  return from <= to ? monthDay >= from && monthDay <= to : monthDay >= from || monthDay <= to;
}

/**
 * 年度の営業日。土日・祝日・年末年始休暇の平日を除き、夏期休暇の日数を引く。
 * 祝日データが無い年が混じれば null。
 */
export function fiscalYearBusinessDays(fiscalYear: number, rule: WorkRule): number | null {
  if (!MONTH_DAY.test(rule.yearEndFrom) || !MONTH_DAY.test(rule.yearEndTo)) {
    throw new Error(`wage: invalid year-end ${rule.yearEndFrom}〜${rule.yearEndTo}`);
  }
  if (!Number.isInteger(rule.summerLeaveDays) || rule.summerLeaveDays < 0) {
    throw new Error(`wage: invalid summerLeaveDays ${rule.summerLeaveDays}`);
  }
  if (!HOLIDAY_YEARS.has(fiscalYear) || !HOLIDAY_YEARS.has(fiscalYear + 1)) return null;
  let days = 0;
  const end = `${fiscalYear + 1}-03-31`;
  for (let d = `${fiscalYear}-04-01`; d <= end; d = addDays(d, 1)) {
    const dow = parseIsoDate(d).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    if (Object.hasOwn(JP_HOLIDAYS, d)) continue;
    if (inYearEnd(d.slice(5), rule.yearEndFrom, rule.yearEndTo)) continue;
    days += 1;
  }
  const net = days - rule.summerLeaveDays;
  if (net <= 0) throw new Error(`wage: 営業日が 0 以下です（${fiscalYear} 年度）`);
  return net;
}

/** 年度（4 月始まり）。'2027-01-04' → 2026。 */
export function fiscalYearOfDate(date: string): number {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return m >= 4 ? y : y - 1;
}

/** 月平均所定労働時間。 */
export function monthlyScheduledHours(rule: WorkRule, fiscalYear: number): number | null {
  const days = fiscalYearBusinessDays(fiscalYear, rule);
  if (days === null) return null;
  return (days * dailyScheduledHours(rule)) / 12;
}

/** 給与ベースの時給。ルールか祝日データが無ければ null。 */
export function hourlyWage(monthlySalary: number, rules: readonly WorkRule[], date: string): number | null {
  if (!Number.isInteger(monthlySalary) || monthlySalary < 0) throw new Error(`wage: invalid monthlySalary ${monthlySalary}`);
  if (!isIsoDate(date)) throw new Error(`wage: invalid date ${date}`);
  const rule = ruleOn(rules, date);
  if (rule === null) return null;
  const scheduled = monthlyScheduledHours(rule, fiscalYearOfDate(date));
  if (scheduled === null) return null;
  return monthlySalary / (scheduled + rule.fixedOvertimeHours * rule.overtimePremium);
}

/** date 時点で効いている月収（effective_on ≤ date で最も新しい行）。無ければ null。 */
export function salaryOn(compensation: readonly { effectiveOn: string; monthlySalary: number }[], date: string): number | null {
  let current: { effectiveOn: string; monthlySalary: number } | null = null;
  for (const c of compensation) {
    if (c.effectiveOn <= date && (current === null || c.effectiveOn > current.effectiveOn)) current = c;
  }
  return current === null ? null : current.monthlySalary;
}

/** ログ 1 行のコスト（円・整数）。 */
export function logCost(hours: number, overtimeHours: number, wage: Wage): number {
  if (!Number.isFinite(hours) || !Number.isFinite(overtimeHours) || overtimeHours < 0 || overtimeHours > hours) {
    throw new Error(`wage: invalid hours=${hours} overtime=${overtimeHours}`);
  }
  const base = (hours - overtimeHours) * wage.hourly + overtimeHours * wage.hourly * wage.overtimePremium;
  return Math.round(base * (1 + wage.welfarePct / 100));
}

export type WageSources = {
  rules: readonly WorkRule[];
  /** メンバー id → 報酬の履歴。 */
  compensation: ReadonlyMap<number, readonly { effectiveOn: string; monthlySalary: number }[]>;
  /** 週の月曜 → その週が入る期の法定福利費率（％）。期に入らなければ null。 */
  welfarePctOn: (weekStart: string) => number | null;
};

/** DB から読んだ材料で WageLookup を作る。 */
export function makeWageLookup(src: WageSources): WageLookup {
  return (memberId, weekStart) => {
    const comp = src.compensation.get(memberId);
    if (!comp) return null;
    const salary = salaryOn(comp, weekStart);
    if (salary === null) return null;
    const hourly = hourlyWage(salary, src.rules, weekStart);
    if (hourly === null) return null;
    const welfarePct = src.welfarePctOn(weekStart);
    if (welfarePct === null) return null;
    const rule = ruleOn(src.rules, weekStart)!;
    return { hourly, overtimePremium: rule.overtimePremium, welfarePct };
  };
}

/** 月の固定残業時間（その月の 1 日に効いているルール）。ルールが無ければ null。 */
export function fixedOvertimeHoursOn(rules: readonly WorkRule[], month: string): number | null {
  return ruleOn(rules, `${month}-01`)?.fixedOvertimeHours ?? null;
}
