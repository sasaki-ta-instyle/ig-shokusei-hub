/**
 * 人件費 = その職制として書かれたログ時間 × その職制の単価。
 * 受け手職制のメンバーが社内外注タスクに書いたログは、work_logs.shokusei_id = 受け手なので受け手の人件費になる。
 */
import { cost } from "./cost";
import type { WorkLogIn } from "./types";

export function logHours(logs: readonly WorkLogIn[], shokuseiId: number): number {
  // 0.5 刻みなので 2 倍して整数で足すと誤差が出ない
  const halves = logs.filter((l) => l.shokuseiId === shokuseiId).reduce((s, l) => s + Math.round(l.hours * 2), 0);
  return halves / 2;
}

export function laborCost(logs: readonly WorkLogIn[], shokuseiId: number, hourlyRate: number): number {
  return cost(logHours(logs, shokuseiId), hourlyRate);
}

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDate(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error(`invalid date: ${iso}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** today（含む）から periodEnd（含む）までの残り週数。端数は切り上げ、過ぎていれば 0。 */
export function remainingWeeks(today: string, periodEnd: string): number {
  const days = (parseDate(periodEnd) - parseDate(today)) / DAY_MS + 1;
  return days <= 0 ? 0 : Math.ceil(days / 7);
}

/**
 * 直近 4 週の平均週時間（その職制のログ）。asOfWeekStart（含む）から遡って 4 週。
 * ログが無い週は 0 時間として平均する。
 */
export function recentWeeklyAverageHours(
  logs: readonly WorkLogIn[],
  shokuseiId: number,
  asOfWeekStart: string,
  weeks = 4,
): number {
  const end = parseDate(asOfWeekStart);
  const start = end - (weeks - 1) * 7 * DAY_MS;
  const inRange = logs.filter((l) => {
    if (l.shokuseiId !== shokuseiId) return false;
    const t = parseDate(l.weekStart);
    return t >= start && t <= end;
  });
  return logHours(inRange, shokuseiId) / weeks;
}

/** 人件費の約束済み（見込み）= 直近 4 週の平均週時間 × 期末までの残り週 × 単価。 */
export function laborCommitted(avgWeeklyHours: number, weeksLeft: number, hourlyRate: number): number {
  return cost(avgWeeklyHours * weeksLeft, hourlyRate);
}
