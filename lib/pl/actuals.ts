/**
 * プロジェクトページの実績時間・コスト（純関数）。式は cost / sum を使う。
 * 承認済みと未承認を分けて返す（PL・台帳の「実績」は承認済みだけ。未承認は別に並べて見せる）。
 */
import { cost, sum } from "./cost";

export type LogForTotals = {
  taskId: number | null;
  memberId: number;
  shokuseiId: number;
  /** 週の月曜 'YYYY-MM-DD'。 */
  weekStart: string;
  hours: number;
  approved: boolean;
};

/** 職制 × 週 → 社内時間単価。期に入らない・未登録は null。 */
export type RateLookup = (shokuseiId: number, weekStart: string) => number | null;

export type ActualHoursCost = {
  hours: number;
  cost: number;
  /** 単価が引けなかったログがある（cost はその分を含まない）。 */
  missingRate: boolean;
};
export type ActualSplit = { approved: ActualHoursCost; pending: ActualHoursCost };

function hoursCost(logs: readonly LogForTotals[], rateOf: RateLookup): ActualHoursCost {
  // 0.5 刻みなので 2 倍して整数で足すと誤差が出ない
  const halves = sum(logs.map((l) => Math.round(l.hours * 2)));
  let missingRate = false;
  const costs = logs.map((l) => {
    const rate = rateOf(l.shokuseiId, l.weekStart);
    if (rate === null) {
      missingRate = true;
      return 0;
    }
    return cost(l.hours, rate);
  });
  return { hours: halves / 2, cost: sum(costs), missingRate };
}

export function splitActuals(logs: readonly LogForTotals[], rateOf: RateLookup): ActualSplit {
  return {
    approved: hoursCost(
      logs.filter((l) => l.approved),
      rateOf,
    ),
    pending: hoursCost(
      logs.filter((l) => !l.approved),
      rateOf,
    ),
  };
}

function groupBy<K>(logs: readonly LogForTotals[], keyOf: (l: LogForTotals) => K | null, rateOf: RateLookup): Map<K, ActualSplit> {
  const groups = new Map<K, LogForTotals[]>();
  for (const l of logs) {
    const k = keyOf(l);
    if (k === null) continue;
    const g = groups.get(k);
    if (g) g.push(l);
    else groups.set(k, [l]);
  }
  return new Map([...groups].map(([k, g]) => [k, splitActuals(g, rateOf)]));
}

/** タスクごと（task_id の無いログは入らない）。 */
export function actualsByTask(logs: readonly LogForTotals[], rateOf: RateLookup): Map<number, ActualSplit> {
  return groupBy(logs, (l) => l.taskId, rateOf);
}

/** メンバーごと。 */
export function actualsByMember(logs: readonly LogForTotals[], rateOf: RateLookup): Map<number, ActualSplit> {
  return groupBy(logs, (l) => l.memberId, rateOf);
}
