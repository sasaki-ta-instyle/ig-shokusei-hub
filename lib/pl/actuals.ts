/**
 * プロジェクトページの実績時間・コスト（純関数）。コストはメンバーの実際の給与から出す時給（wage.ts の logCost）。
 * 承認済みと未承認を分けて返す（PL・台帳の「実績」は承認済みだけ。未承認は別に並べて見せる）。
 * 経費で持つ人（グレード I・社員以外。wage.ts の EXPENSED）のログは時間に入れ、円は 0（時給なしにはしない）。
 */
import { sum } from "./cost";
import { isExpensed, logCost, type WageLookup } from "./wage";

export type LogForTotals = {
  taskId: number | null;
  memberId: number;
  shokuseiId: number;
  /** 週の月曜 'YYYY-MM-DD'。 */
  weekStart: string;
  hours: number;
  /** hours のうち残業。 */
  overtimeHours: number;
  approved: boolean;
};

export type ActualHoursCost = {
  hours: number;
  /** hours のうち残業。 */
  overtimeHours: number;
  cost: number;
  /** 時給が引けなかったログがある（cost はその分を含まない。時間には入っている）。 */
  missingWage: boolean;
};
export type ActualSplit = { approved: ActualHoursCost; pending: ActualHoursCost };

/** 0.5 刻みの時間を誤差なく足す。 */
const sumHalves = (values: readonly number[]) => sum(values.map((h) => Math.round(h * 2))) / 2;

export function hoursCost(logs: readonly LogForTotals[], wageOf: WageLookup): ActualHoursCost {
  let missingWage = false;
  const costs = logs.map((l) => {
    const wage = wageOf(l.memberId, l.weekStart);
    if (wage === null) {
      missingWage = true;
      return 0;
    }
    // 経費で持つ人（グレード I・社員以外）は時間だけ数え、0 円（時給なしではない）
    if (isExpensed(wage)) return 0;
    return logCost(l.hours, l.overtimeHours, wage);
  });
  return {
    hours: sumHalves(logs.map((l) => l.hours)),
    overtimeHours: sumHalves(logs.map((l) => l.overtimeHours)),
    cost: sum(costs),
    missingWage,
  };
}

export function splitActuals(logs: readonly LogForTotals[], wageOf: WageLookup): ActualSplit {
  return {
    approved: hoursCost(
      logs.filter((l) => l.approved),
      wageOf,
    ),
    pending: hoursCost(
      logs.filter((l) => !l.approved),
      wageOf,
    ),
  };
}

function groupBy<K>(logs: readonly LogForTotals[], keyOf: (l: LogForTotals) => K | null, wageOf: WageLookup): Map<K, ActualSplit> {
  const groups = new Map<K, LogForTotals[]>();
  for (const l of logs) {
    const k = keyOf(l);
    if (k === null) continue;
    const g = groups.get(k);
    if (g) g.push(l);
    else groups.set(k, [l]);
  }
  return new Map([...groups].map(([k, g]) => [k, splitActuals(g, wageOf)]));
}

/** タスクごと（task_id の無いログは入らない）。 */
export function actualsByTask(logs: readonly LogForTotals[], wageOf: WageLookup): Map<number, ActualSplit> {
  return groupBy(logs, (l) => l.taskId, wageOf);
}

/** メンバーごと。 */
export function actualsByMember(logs: readonly LogForTotals[], wageOf: WageLookup): Map<number, ActualSplit> {
  return groupBy(logs, (l) => l.memberId, wageOf);
}

/** 職制ごと（ログを書いた職制）。 */
export function actualsByShokusei(logs: readonly LogForTotals[], wageOf: WageLookup): Map<number, ActualSplit> {
  return groupBy(logs, (l) => l.shokuseiId, wageOf);
}
