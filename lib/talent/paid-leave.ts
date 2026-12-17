/**
 * 有休（純関数）：付与日数と有効期間。指標 paid_leave_usage（年ごと・◯/◯）の分母に使う（lib/talent/metric-totals.ts）。
 *
 * 「年」は人ごとの付与の年：入社日の応当日（基準日）から 1 年。期間キー 'YYYY' は基準日の年。
 *   入社年（期間キー = 入社した年）は 10 日（入社日に 5 日・半年後に 5 日）。
 *   以降は基準日ごとに勤続年数で決まる：1 年 11 日 / 2 年 12 日 / 3 年 14 日 / 4 年 16 日 / 5 年 18 日 / 6 年〜 20 日。
 *   有効期間は付与日から 2 年。
 */
import { addDays } from "@/lib/dates";

export const PAID_LEAVE_METRIC_KEY = "paid_leave_usage";

/** 入社年の付与日数。 */
const FIRST_YEAR_DAYS = 10;
/** 勤続 1 年〜6 年以上の付与日数（添字 = 勤続年数 - 1。最後の値が 6 年以上）。 */
const DAYS_BY_TENURE = [11, 12, 14, 16, 18, 20] as const;

/** その年（基準日の年）に付与される日数。入社日が無い・入社前の年は null。 */
export function paidLeaveGrantDays(hireDate: string | null, yearKey: string): number | null {
  if (!hireDate || !/^\d{4}$/.test(yearKey)) return null;
  const years = Number(yearKey) - Number(hireDate.slice(0, 4));
  if (years < 0) return null;
  if (years === 0) return FIRST_YEAR_DAYS;
  return DAYS_BY_TENURE[Math.min(years, DAYS_BY_TENURE.length) - 1];
}

/** その年の基準日と、そこで付与した分の有効期限（基準日から 2 年の前日）。'YYYY-MM-DD'。 */
export function paidLeaveTerm(hireDate: string | null, yearKey: string): { grantedOn: string; expiresOn: string } | null {
  if (paidLeaveGrantDays(hireDate, yearKey) === null || !hireDate) return null;
  const year = Number(yearKey);
  return { grantedOn: anniversary(hireDate, year), expiresOn: addDays(anniversary(hireDate, year + 2), -1) };
}

/** 入社日の year 年の応当日（2/29 入社はうるう年でない年は 2/28）。 */
function anniversary(hireDate: string, year: number): string {
  const month = Number(hireDate.slice(5, 7));
  const day = Number(hireDate.slice(8, 10));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

