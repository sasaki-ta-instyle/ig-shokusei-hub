/**
 * PL の「期初（計画）」列（plan_snapshots.data）。純関数。
 *
 * 計画の作り方：「計画を確定」を押した時点の、期末までの見込み。
 *   予算 = 予算、社内売上 = 検収済みの社内売上（見込みを入れる場所はまだ無い）、
 *   人件費 = 使った ＋ 約束済み（直近 4 週の平均 × 残り週）、社内外注 = 検収済み ＋ 発注済み、
 *   社外支出 = 払った ＋ 約束済み。
 * 会社別の計画は、その時点の会社別の実績の行（人件費などの見込みは職制全体にしか無いため）。
 */
import { pl, type CompanyPl, type PlLines, type PlPlanSnapshot, type PlResult, type ShokuseiPlResult } from "./pl";
import { NO_COMPANY, type CompanyKey } from "./types";

const linesOf = (r: PlLines): PlLines => ({
  budget: r.budget,
  internalSales: r.internalSales,
  laborCost: r.laborCost,
  internalOrders: r.internalOrders,
  externalSpend: r.externalSpend,
});

export function planSnapshotFrom(result: ShokuseiPlResult): PlPlanSnapshot {
  const w = result.wallet;
  return {
    version: 1,
    lines: {
      budget: result.actual.budget,
      internalSales: result.actual.internalSales,
      laborCost: w.usedBreakdown.labor + w.committedBreakdown.labor,
      internalOrders: w.usedBreakdown.orders + w.committedBreakdown.orders,
      externalSpend: w.usedBreakdown.external + w.committedBreakdown.external,
    },
    byCompany: result.byCompany.map((c: CompanyPl) => ({ companyId: c.companyId, lines: linesOf(c) })),
  };
}

const LINE_KEYS = ["budget", "internalSales", "laborCost", "internalOrders", "externalSpend"] as const;

function isLines(v: unknown): v is PlLines {
  if (typeof v !== "object" || v === null) return false;
  return LINE_KEYS.every((k) => Object.hasOwn(v, k) && Number.isSafeInteger((v as Record<string, unknown>)[k]));
}

function isCompanyKey(v: unknown): v is CompanyKey {
  return v === NO_COMPANY || (typeof v === "number" && Number.isSafeInteger(v) && v > 0);
}

/** DB の jsonb を PlPlanSnapshot に。形が違えば null（壊れた計画を数字として出さない）。 */
export function parsePlanSnapshot(data: unknown): PlPlanSnapshot | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.version !== 1 || !isLines(d.lines) || !Array.isArray(d.byCompany)) return null;
  const byCompany: PlPlanSnapshot["byCompany"] = [];
  for (const c of d.byCompany) {
    if (typeof c !== "object" || c === null) return null;
    const cc = c as Record<string, unknown>;
    if (!isCompanyKey(cc.companyId) || !isLines(cc.lines)) return null;
    byCompany.push({ companyId: cc.companyId, lines: linesOf(cc.lines) });
  }
  return { version: 1, lines: linesOf(d.lines), byCompany };
}

/** 計画の行を PL（収入・支出・利益）に。 */
export function planResult(snapshot: PlPlanSnapshot): PlResult {
  return pl(snapshot.lines);
}

/** 差 = 実績 − 計画。計画が無ければ null。 */
export function diff(actual: number, plan: number | null): number | null {
  return plan === null ? null : actual - plan;
}
