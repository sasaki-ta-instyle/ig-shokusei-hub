/**
 * 360度評価の割り当て（純関数）。組は管理者が組む r360_groups（上長ラインの三人組とは別）。
 * - 評価相手：同じ組のほかの人（1 人が入れる組は 1 つだけ）
 * - 割り当て：相手が 1 人以上いる人に自己評価（self）1 件、相手ごとに他者評価（peer）1 件（P が相手を評価する）
 * 呼ぶ側は在籍中の人だけに絞った組を渡す（アーカイブ済みの人は相手にしない）。peer は必ず両方向に出る。
 */

/** 組の人数。基本は 3 人。端数（中途入社など）のために 2〜4 人まで組める。 */
export const R360_GROUP_MIN = 2;
export const R360_GROUP_MAX = 4;

/** 組 = メンバー id の並び。 */
export type R360GroupIn = readonly number[];

/** P の評価相手。id の昇順。 */
export function peersOf(memberId: number, groups: readonly R360GroupIn[]): number[] {
  const g = groups.find((x) => x.includes(memberId));
  if (!g) return [];
  return [...new Set(g)].filter((id) => id !== memberId).sort((a, b) => a - b);
}

export type PlannedAssignment = { raterId: number; rateeId: number; kind: "self" | "peer" };

export function planAssignments(groups: readonly R360GroupIn[]): PlannedAssignment[] {
  const out: PlannedAssignment[] = [];
  const people = [...new Set(groups.flat())].sort((a, b) => a - b);
  for (const id of people) {
    const peers = peersOf(id, groups);
    if (peers.length === 0) continue;
    out.push({ raterId: id, rateeId: id, kind: "self" });
    for (const p of peers) out.push({ raterId: id, rateeId: p, kind: "peer" });
  }
  return out;
}

const pairKey = (a: { raterId: number; rateeId: number }) => `${a.raterId}>${a.rateeId}`;

/**
 * 回答中の期で組を組み替えたときの差分。足す = 予定にあって今無いもの。消す = 今あって予定に無く、まだ提出していないもの。
 * 提出済みの割り当ては組から外れても残す（出した回答は結果に入れる）。
 */
export function diffAssignments(
  current: readonly { id: number; raterId: number; rateeId: number; submitted: boolean }[],
  planned: readonly PlannedAssignment[],
): { add: PlannedAssignment[]; removeIds: number[] } {
  const now = new Set(current.map(pairKey));
  const want = new Set(planned.map(pairKey));
  return {
    add: planned.filter((p) => !now.has(pairKey(p))),
    removeIds: current.filter((c) => !c.submitted && !want.has(pairKey(c))).map((c) => c.id),
  };
}

/** 期の period_key の形（talent_metric_values の半期と同じ。'YYYYH1' = 4〜9 月 / 'YYYYH2' = 10〜3 月）。DB の check と同じ。 */
export const R360_PERIOD_KEY = /^\d{4}H[12]$/;
