/**
 * 人件費 = その職制として書かれたログ 1 行ずつのコスト（メンバーの実際の給与から出す時給。lib/pl/wage.ts の logCost）の合計。
 * 受け手職制のメンバーが社内外注タスクに書いたログは、work_logs.shokusei_id = 受け手なので受け手の人件費になる。
 * 時給が引けないログ（報酬が無い人など）は時間には入れ、円には入れず missingWage を立てる（0 円として黙って通さない）。
 * 経費で持つ人（グレード I・雇用区分が社員以外。社員以外の人件費＝社外支出の種類「派遣・業務委託・アルバイト・社長」で持つ）のログは時間に入れ、円は 0（時給なしにはしない）。
 */
import type { WorkLogIn } from "./types";
import { isExpensed, logCost, type WageLookup } from "./wage";

export function logHours(logs: readonly WorkLogIn[], shokuseiId: number): number {
  // 0.5 刻みなので 2 倍して整数で足すと誤差が出ない
  const halves = logs.filter((l) => l.shokuseiId === shokuseiId).reduce((s, l) => s + Math.round(l.hours * 2), 0);
  return halves / 2;
}

/** 円の合計と、時給が引けなかったログがあったか。 */
export type LaborCost = { cost: number; missingWage: boolean };

/** その職制として書かれたログのコストの合計（ログ 1 行ずつ丸めてから足す）。 */
export function laborCost(logs: readonly WorkLogIn[], shokuseiId: number, wageOf: WageLookup): LaborCost {
  let cost = 0;
  let missingWage = false;
  for (const l of logs) {
    if (l.shokuseiId !== shokuseiId) continue;
    const wage = wageOf(l.memberId, l.weekStart);
    if (wage === null) {
      missingWage = true;
      continue;
    }
    if (isExpensed(wage)) continue;
    cost += logCost(l.hours, l.overtimeHours, wage);
  }
  return { cost, missingWage };
}

/** その職制として書かれたログのうち、経費で持つ人（グレード I・社員以外）の時間。人件費の円には入らない（社外支出で持つ）。 */
export function expensedHours(logs: readonly WorkLogIn[], shokuseiId: number, wageOf: WageLookup): number {
  const halves = logs
    .filter((l) => l.shokuseiId === shokuseiId && isExpensed(wageOf(l.memberId, l.weekStart)))
    .reduce((s, l) => s + Math.round(l.hours * 2), 0);
  return halves / 2;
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
 * 直近 4 週の平均週コスト（その職制のログ。円、丸める前）。asOfWeekStart（含む）から遡って 4 週。
 * ログが無い週は 0 円として平均する。
 */
export function recentWeeklyAverageCost(
  logs: readonly WorkLogIn[],
  shokuseiId: number,
  asOfWeekStart: string,
  wageOf: WageLookup,
  weeks = 4,
): { cost: number; missingWage: boolean } {
  const end = parseDate(asOfWeekStart);
  const start = end - (weeks - 1) * 7 * DAY_MS;
  const inRange = logs.filter((l) => {
    const t = parseDate(l.weekStart);
    return t >= start && t <= end;
  });
  const total = laborCost(inRange, shokuseiId, wageOf);
  return { cost: total.cost / weeks, missingWage: total.missingWage };
}

/** 人件費の約束済み（見込み）= 直近 4 週の平均週コスト × 期末までの残り週。円は四捨五入。 */
export function laborCommitted(avgWeeklyCost: number, weeksLeft: number): number {
  if (!Number.isFinite(avgWeeklyCost) || !Number.isFinite(weeksLeft) || weeksLeft < 0) {
    throw new Error(`laborCommitted: invalid input avg=${avgWeeklyCost} weeks=${weeksLeft}`);
  }
  return Math.round(avgWeeklyCost * weeksLeft);
}
