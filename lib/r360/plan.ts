/**
 * 360度評価の割り当て（純関数）。三人組の決め方は lib/talent/trio.ts の trioGroupsOf をそのまま使う（写しを持たない）。
 * - 評価相手：P が入っている全ての三人組の全員（長＋メンバー）から P を除いた人
 * - 割り当て：相手が 1 人以上いる人に自己評価（self）1 件、(P, 相手) の組ごとに他者評価（peer）1 件（P が相手を評価する）
 * 期を開いた時点の写し（r360_cycle_people）に対して使う。三人組は対称なので peer は必ず両方向に出る。
 */
import { trioGroupsOf, type TrioMemberIn } from "@/lib/talent/trio";

/** P の評価相手。id の昇順。 */
export function peersOf(memberId: number, members: readonly TrioMemberIn[]): number[] {
  const out = new Set<number>();
  for (const g of trioGroupsOf(memberId, members)) {
    out.add(g.leaderId);
    for (const id of g.memberIds) out.add(id);
  }
  out.delete(memberId);
  return [...out].sort((a, b) => a - b);
}

export type PlannedAssignment = { raterId: number; rateeId: number; kind: "self" | "peer" };

export function planAssignments(members: readonly TrioMemberIn[]): PlannedAssignment[] {
  const out: PlannedAssignment[] = [];
  for (const m of [...members].sort((a, b) => a.id - b.id)) {
    const peers = peersOf(m.id, members);
    if (peers.length === 0) continue;
    out.push({ raterId: m.id, rateeId: m.id, kind: "self" });
    for (const p of peers) out.push({ raterId: m.id, rateeId: p, kind: "peer" });
  }
  return out;
}

/** 期の period_key の形（talent_metric_values の半期と同じ。'YYYYH1' = 4〜9 月 / 'YYYYH2' = 10〜3 月）。DB の check と同じ。 */
export const R360_PERIOD_KEY = /^\d{4}H[12]$/;
