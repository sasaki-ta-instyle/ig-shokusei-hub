/**
 * 目標シートの ① VALUE評価に使う 360度評価の値（サーバ専用・読むだけ）。
 * 値はシートに書かず、開くたびに職制ハブの 360度評価から出す：
 * - 使う期：r360_cycles のうち status = 'closed' で period_key が目標シートの期のコード（'YYYYH1' / 'YYYYH2'）と同じもの。
 *   いくつかあれば、いちばん最近締めたもの。回答中・下書きの期は使わない
 * - 値：その人の他者評価の平均（提出済みの peer だけ。lib/r360/data.ts の loadResults）を、結果の画面と同じ round1 で丸めたもの。0〜111
 * - 締めた期が無い・提出済みの他者評価が 0 件なら値なし
 * 見る人が 360度評価を見られるか（lib/talent/access.ts の canViewR360）は呼ぶ側が確かめ、見られない人の分は読まない。
 */
import "server-only";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { loadResults } from "@/lib/r360/data";
import { round1 } from "@/lib/r360/score";
import type { AutoValueScore } from "./score";

/** その期のコードの、いちばん最近締めた 360度評価の期。無ければ null。 */
async function closedCycleForPeriod(periodCode: string): Promise<{ id: number } | null> {
  const [c] = await db
    .select({ id: schema.r360Cycles.id })
    .from(schema.r360Cycles)
    .where(and(eq(schema.r360Cycles.status, "closed"), eq(schema.r360Cycles.periodKey, periodCode)))
    .orderBy(sql`${schema.r360Cycles.closedAt} desc nulls last`, desc(schema.r360Cycles.id))
    .limit(1);
  return c ?? null;
}

/** memberIds の人ごとの 360度評価の値（値の無い人は入らない）。 */
export async function loadAutoValueScores(memberIds: readonly number[], periodCode: string): Promise<Map<number, AutoValueScore>> {
  const out = new Map<number, AutoValueScore>();
  if (memberIds.length === 0) return out;
  const cycle = await closedCycleForPeriod(periodCode);
  if (!cycle) return out;
  // 提出済みの他者評価がある人だけを集計する（無い人は値なし）
  const ratees = await db
    .selectDistinct({ rateeId: schema.r360Assignments.rateeId })
    .from(schema.r360Assignments)
    .where(
      and(
        eq(schema.r360Assignments.cycleId, cycle.id),
        eq(schema.r360Assignments.kind, "peer"),
        isNotNull(schema.r360Assignments.submittedAt),
        inArray(schema.r360Assignments.rateeId, [...memberIds]),
      ),
    );
  for (const { rateeId } of ratees) {
    const { summary } = await loadResults(cycle.id, rateeId);
    if (summary.peerAverage === null || summary.peerCount === 0) continue;
    out.set(rateeId, { score: round1(summary.peerAverage), peerCount: summary.peerCount, cycleId: cycle.id });
  }
  return out;
}
