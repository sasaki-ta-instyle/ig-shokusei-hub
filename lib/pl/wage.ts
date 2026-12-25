/**
 * 実際の給与から出す時給と、ログ 1 行のコスト（純関数）。
 *
 * - 勤務ルール（work_rules）は適用日ごとの行。その日に効いているのは effective_on ≤ 日付で最も新しい行
 * - 1 日の所定時間 = 終業 − 始業 − 休憩
 * - 月平均所定労働時間 = 年度（4〜3 月）の営業日 × 1 日の所定時間 ÷ 12
 *   営業日 = 土日・祝日・年末年始休暇（yearEndFrom〜yearEndTo の平日）を除き、夏期休暇の日数を引いた日数
 * - 時給 = 月収（固定残業手当込み）÷（月平均所定労働時間 ＋ 固定残業時間 × 割増）
 * - 時間あたりの上乗せ = {（家賃補助 ＋ 交通費）×（1 ＋ 法定福利費率）＋ 確定拠出 ＋ 1 人あたりの費用の合計}
 *   ÷（月平均所定労働時間 ＋ 固定残業時間）。手当・費用はその週（ログの週の月曜）に効いているもの
 * - ログのコスト = {（時間 − うち残業）× 時給 ＋ うち残業 × 時給 × 割増}×（1 ＋ 法定福利費率）＋ 時間 × 上乗せ。
 *   上乗せには割増を掛けない（残業時間にも同じ額）。円は最後に 1 回四捨五入
 * - 報酬・ルール・期が引けない人は時給なし（null）。0 円にはしない
 * - その週（月曜）にグレード I（月収を明かさない社長。lib/talent/grades の payUndisclosed）か、雇用区分が社員以外
 *   （アルバイト・派遣・業務委託。employment_changes）の人は、人件費ではなく社員以外の人件費
 *   （社外支出の種類「派遣・業務委託・アルバイト・社長」）で持つ。時給の代わりに EXPENSED を返し、ログは時間だけ数えて 0 円（時給なしにはしない）
 */
import { JP_HOLIDAYS } from "../holidays-data";
import { addDays, isIsoDate, parseIsoDate } from "../dates";
import { isPayUndisclosed } from "../talent/grades";
import type { EmploymentCategory } from "@/db/schema";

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
  /**
   * 時間あたりの上乗せ（手当と 1 人あたりの費用。円、小数のまま）。家賃補助・交通費の分は法定福利費込み。
   * 割増も法定福利費も掛けずに 時間 × これ を足す。省略は 0。
   */
  extraHourly?: number;
  /** 人件費ではなく経費で持つ人（グレード I・社員以外）の印。EXPENSED だけが true。 */
  expensed?: true;
};

/**
 * 人件費ではなく経費（社外支出の「派遣・業務委託・アルバイト・社長」）で持つ人（グレード I・社員以外）。ログは時間だけ数え、0 円。
 * 時給 0・上乗せ 0 の Wage なので、印を見落としても logCost は 0 円になる（人件費に混ざらない）。
 */
export const EXPENSED: Readonly<Wage> = Object.freeze({ hourly: 0, overtimePremium: 1, welfarePct: 0, extraHourly: 0, expensed: true as const });
export type Expensed = typeof EXPENSED;

/** メンバー × 週の月曜 → 時給。経費で持つ人なら EXPENSED。引けなければ null（コストに入れず「時給なし」）。 */
export type WageLookup = (memberId: number, weekStart: string) => Wage | null;

/** 経費で持つ人か（WageLookup の結果）。 */
export function isExpensed(w: Wage | null): boolean {
  return w !== null && w.expensed === true;
}

/** 人ごとの手当（月額・円）。適用日から次の行の前日まで効く。 */
export type Allowance = { effectiveOn: string; dcMonthly: number; housingMonthly: number; commuteMonthly: number };
/** 1 人あたりの費用（全員に掛かるツールなどの月額・円）。名前ごとに、その日に効いている最新の行の額。 */
export type PerHeadCost = { name: string; effectiveOn: string; monthlyAmount: number };
/** 人ごとのツール（その人だけが使うものの月額・円）。形と効き方は 1 人あたりの費用と同じ（名前ごとに最新の行、やめたら 0 の行）。 */
export type MemberTool = PerHeadCost;
/** グレードの履歴の 1 行。 */
export type GradeChangeIn = { effectiveOn: string; grade: string };
/** 雇用区分の履歴の 1 行。 */
export type EmploymentChangeIn = { effectiveOn: string; category: EmploymentCategory };

/** date（含む）に効いている行（effective_on ≤ date で最も新しい行）。無ければ null。 */
function latestOn<T extends { effectiveOn: string }>(rows: readonly T[], date: string): T | null {
  let current: T | null = null;
  for (const r of rows) {
    if (r.effectiveOn <= date && (current === null || r.effectiveOn > current.effectiveOn)) current = r;
  }
  return current;
}

const isYen = (v: number) => Number.isInteger(v) && v >= 0;

/** date に効いている手当。無ければ null。 */
export function allowanceOn(rows: readonly Allowance[], date: string): Allowance | null {
  const a = latestOn(rows, date);
  if (a !== null && (!isYen(a.dcMonthly) || !isYen(a.housingMonthly) || !isYen(a.commuteMonthly))) {
    throw new Error(`wage: invalid allowance on ${a.effectiveOn}`);
  }
  return a;
}

/** date に効いている 1 人あたりの費用（または人ごとのツール）の合計（名前ごとに最新の行。やめた費用は 0 の行）。 */
export function perHeadTotalOn(costs: readonly PerHeadCost[], date: string): number {
  const byName = new Map<string, PerHeadCost[]>();
  for (const c of costs) {
    const list = byName.get(c.name);
    if (list) list.push(c);
    else byName.set(c.name, [c]);
  }
  let total = 0;
  for (const list of byName.values()) {
    const c = latestOn(list, date);
    if (c === null) continue;
    if (!isYen(c.monthlyAmount)) throw new Error(`wage: invalid per-head cost ${c.name} ${c.monthlyAmount}`);
    total += c.monthlyAmount;
  }
  return total;
}

/** date に効いている名前ごとの行（額が 0＝やめたものは除く）。名前順。画面の「今の一覧」用。 */
export function perHeadItemsOn(costs: readonly PerHeadCost[], date: string): PerHeadCost[] {
  const names = [...new Set(costs.map((c) => c.name))].sort((a, b) => a.localeCompare(b, "ja"));
  const out: PerHeadCost[] = [];
  for (const name of names) {
    const c = latestOn(
      costs.filter((x) => x.name === name),
      date,
    );
    if (c === null) continue;
    if (!isYen(c.monthlyAmount)) throw new Error(`wage: invalid per-head cost ${c.name} ${c.monthlyAmount}`);
    if (c.monthlyAmount > 0) out.push(c);
  }
  return out;
}

/** 個人インフラの今の月額（人のページ）。法定福利費を掛ける前の額。 */
export type InfraMonthly = {
  dc: number;
  housing: number;
  commute: number;
  /** 共通のツール（1 人あたりの費用）の合計。 */
  common: number;
  /** 人ごとのツールの合計。 */
  personal: number;
  /** 上の合計。 */
  total: number;
};

export function infraMonthlyOn(
  allowances: readonly Allowance[],
  perHead: readonly PerHeadCost[],
  tools: readonly MemberTool[],
  date: string,
): InfraMonthly {
  const a = allowanceOn(allowances, date);
  const dc = a?.dcMonthly ?? 0;
  const housing = a?.housingMonthly ?? 0;
  const commute = a?.commuteMonthly ?? 0;
  const common = perHeadTotalOn(perHead, date);
  const personal = perHeadTotalOn(tools, date);
  return { dc, housing, commute, common, personal, total: dc + housing + commute + common + personal };
}

/** date 時点のグレード。無ければ null。 */
export function gradeOn(changes: readonly GradeChangeIn[], date: string): string | null {
  return latestOn(changes, date)?.grade ?? null;
}

/** date 時点の雇用区分。行が無ければ社員（employee）。知らない値は止める。 */
export function employmentOn(changes: readonly EmploymentChangeIn[], date: string): EmploymentCategory {
  const c = latestOn(changes, date);
  if (c === null) return "employee";
  if (!EMPLOYMENT_CATEGORY_SET.has(c.category)) throw new Error(`wage: invalid employment category ${String(c.category)}`);
  return c.category;
}

const EMPLOYMENT_CATEGORY_SET: ReadonlySet<string> = new Set<EmploymentCategory>(["employee", "part_time", "dispatch", "contractor"]);

/** 社員以外（アルバイト・派遣・業務委託）か。職制 PL で人件費に入れず、社員以外の人件費で持つ。 */
export function isNonEmployee(category: EmploymentCategory): boolean {
  return category !== "employee";
}

/** 経費で持つかの材料（グレードと雇用区分の履歴）。 */
export type ExpensedSources = { grades: readonly GradeChangeIn[]; employment: readonly EmploymentChangeIn[] };

/**
 * date 時点で人件費ではなく経費で持つ人か。グレード I（社長）か、雇用区分が社員以外（アルバイト・派遣・業務委託）。
 * 時給（週の月曜）と月の人件費の素（月末）で同じ判定を使う。
 */
export function isExpensedOn(src: ExpensedSources, date: string): boolean {
  return isPayUndisclosed(gradeOn(src.grades, date)) || isNonEmployee(employmentOn(src.employment, date));
}

/**
 * 月額のうち人件費に足す分（法定福利費は家賃補助・交通費にだけ掛ける）。
 * = （家賃補助 ＋ 交通費）×（1 ＋ 法定福利費率）＋ 確定拠出 ＋ ツール代（1 人あたりの費用 ＋ 人ごとのツールの合計）（円、小数のまま）。
 */
export function monthlyExtra(allowance: Allowance | null, perHeadTotal: number, welfarePct: number): number {
  if (!isYen(perHeadTotal)) throw new Error(`wage: invalid tool total ${perHeadTotal}`);
  const welfared = allowance ? allowance.housingMonthly + allowance.commuteMonthly : 0;
  const unwelfared = (allowance ? allowance.dcMonthly : 0) + perHeadTotal;
  return welfared * (1 + welfarePct / 100) + unwelfared;
}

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

/** date（'YYYY-MM-DD'）がそのルールの年末年始休暇に入るか。 */
export function isYearEndHoliday(date: string, rule: WorkRule): boolean {
  return inYearEnd(date.slice(5), rule.yearEndFrom, rule.yearEndTo);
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

/** date に効いているルールと月平均所定労働時間。ルールか祝日データが無ければ null。 */
function scheduleOn(rules: readonly WorkRule[], date: string): { rule: WorkRule; scheduled: number } | null {
  if (!isIsoDate(date)) throw new Error(`wage: invalid date ${date}`);
  const rule = ruleOn(rules, date);
  if (rule === null) return null;
  const scheduled = monthlyScheduledHours(rule, fiscalYearOfDate(date));
  if (scheduled === null) return null;
  return { rule, scheduled };
}

/** 給与ベースの時給。ルールか祝日データが無ければ null。 */
export function hourlyWage(monthlySalary: number, rules: readonly WorkRule[], date: string): number | null {
  if (!Number.isInteger(monthlySalary) || monthlySalary < 0) throw new Error(`wage: invalid monthlySalary ${monthlySalary}`);
  const s = scheduleOn(rules, date);
  if (s === null) return null;
  return monthlySalary / (s.scheduled + s.rule.fixedOvertimeHours * s.rule.overtimePremium);
}

/** 時間あたりの上乗せ = 月額の上乗せ（monthlyExtra）÷（月平均所定労働時間 ＋ 固定残業時間）。割増は掛けない。ルールが無ければ null。 */
export function extraHourlyOn(monthlyExtraYen: number, rules: readonly WorkRule[], date: string): number | null {
  if (!Number.isFinite(monthlyExtraYen) || monthlyExtraYen < 0) throw new Error(`wage: invalid monthly extra ${monthlyExtraYen}`);
  const s = scheduleOn(rules, date);
  if (s === null) return null;
  return monthlyExtraYen / (s.scheduled + s.rule.fixedOvertimeHours);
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
  const extra = wage.extraHourly ?? 0;
  if (!Number.isFinite(extra) || extra < 0) throw new Error(`wage: invalid extraHourly ${extra}`);
  return Math.round(base * (1 + wage.welfarePct / 100) + hours * extra);
}

export type WageSources = {
  rules: readonly WorkRule[];
  /** メンバー id → 報酬の履歴。 */
  compensation: ReadonlyMap<number, readonly { effectiveOn: string; monthlySalary: number }[]>;
  /** 週の月曜 → その週が入る期の法定福利費率（％）。期に入らなければ null。 */
  welfarePctOn: (weekStart: string) => number | null;
  /** メンバー id → グレードの履歴（その週にグレード I なら経費で持つ人）。省略は誰も該当しない。 */
  grades?: ReadonlyMap<number, readonly GradeChangeIn[]>;
  /** メンバー id → 雇用区分の履歴（その週に社員以外なら経費で持つ人）。省略・行なしは社員。 */
  employment?: ReadonlyMap<number, readonly EmploymentChangeIn[]>;
  /** メンバー id → 手当の履歴。省略は手当なし。 */
  allowances?: ReadonlyMap<number, readonly Allowance[]>;
  /** 1 人あたりの費用（全員に掛かる）。省略はなし。 */
  perHead?: readonly PerHeadCost[];
  /** メンバー id → 人ごとのツールの履歴。省略はなし。 */
  tools?: ReadonlyMap<number, readonly MemberTool[]>;
};

/** DB から読んだ材料で WageLookup を作る。 */
export function makeWageLookup(src: WageSources): WageLookup {
  return (memberId, weekStart) => {
    if (isExpensedOn({ grades: src.grades?.get(memberId) ?? [], employment: src.employment?.get(memberId) ?? [] }, weekStart)) return EXPENSED;
    const comp = src.compensation.get(memberId);
    if (!comp) return null;
    const salary = salaryOn(comp, weekStart);
    if (salary === null) return null;
    const hourly = hourlyWage(salary, src.rules, weekStart);
    if (hourly === null) return null;
    const welfarePct = src.welfarePctOn(weekStart);
    if (welfarePct === null) return null;
    const rule = ruleOn(src.rules, weekStart)!;
    const tools = perHeadTotalOn(src.perHead ?? [], weekStart) + perHeadTotalOn(src.tools?.get(memberId) ?? [], weekStart);
    const extra = monthlyExtra(allowanceOn(src.allowances?.get(memberId) ?? [], weekStart), tools, welfarePct);
    const extraHourly = extraHourlyOn(extra, src.rules, weekStart)!;
    return { hourly, overtimePremium: rule.overtimePremium, welfarePct, extraHourly };
  };
}

/** 月の固定残業時間（その月の 1 日に効いているルール）。ルールが無ければ null。 */
export function fixedOvertimeHoursOn(rules: readonly WorkRule[], month: string): number | null {
  return ruleOn(rules, `${month}-01`)?.fixedOvertimeHours ?? null;
}
