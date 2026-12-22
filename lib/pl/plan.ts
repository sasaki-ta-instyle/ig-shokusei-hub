/**
 * PL の「期初（計画）」列（plan_snapshots.data）。純関数。
 *
 * 計画の作り方：「計画を確定」を押した時点の、期末までの見込み。
 *   予算 = 予算、社内売上 = 検収済みの社内売上（見込みを入れる場所はまだ無い）、
 *   代行売上 = 代行の目標（lib/pl/agency.ts：会社の売上予算 × 率、期の開始日の月収 × 負担の率）、
 *   人件費 = 使った ＋ 約束済み（直近 4 週の平均 × 残り週）、社員以外の人件費 = 払った ＋ 約束済み、
 *   社内外注 = 検収済み ＋ 発注済み、社外支出 = 払った ＋ 約束済み。
 * 会社別の計画は、その時点の会社別の実績の行（人件費などの見込みは職制全体にしか無いため）。
 * 月別の計画は lib/pl/monthly.ts の monthlyPlanLines（月の合計は lines と一致する）。
 *
 * 保存する形は version 4（代行売上を行として持ち、目標に給与の負担が入っているか＝agencySalaryShare も持つ）。古い確定も読む：
 * - version 1〜3 は代行売上を持たない（agencySales = null、agencySalaryShare = false）。目標を作らずに「—」で出す
 * - version 1・2 は社員以外の人件費も持たない（staffLaborCost = null。社外支出の目標にその分が入っている）
 */
import { planPl, type CompanyPl, type PlLines, type PlPlanLines, type PlPlanResult, type PlPlanSnapshot, type ShokuseiPlResult } from "./pl";
import { isMonthKey } from "./months";
import { NO_COMPANY, type CompanyKey } from "./types";

const linesOf = (r: PlLines): PlLines => ({
  budget: r.budget,
  internalSales: r.internalSales,
  agencySales: r.agencySales,
  laborCost: r.laborCost,
  staffLaborCost: r.staffLaborCost,
  internalOrders: r.internalOrders,
  externalSpend: r.externalSpend,
});

/** version 3 の行（代行売上を持たない）。 */
const v3LinesOf = (r: Record<(typeof V3_LINE_KEYS)[number], number>): PlPlanLines => ({
  budget: r.budget,
  internalSales: r.internalSales,
  agencySales: null,
  laborCost: r.laborCost,
  staffLaborCost: r.staffLaborCost,
  internalOrders: r.internalOrders,
  externalSpend: r.externalSpend,
});

/** version 1・2 の行（社員以外の人件費・代行売上を持たない）。 */
const legacyLinesOf = (r: Record<(typeof LEGACY_LINE_KEYS)[number], number>): PlPlanLines => ({
  budget: r.budget,
  internalSales: r.internalSales,
  agencySales: null,
  laborCost: r.laborCost,
  staffLaborCost: null,
  internalOrders: r.internalOrders,
  externalSpend: r.externalSpend,
});

export function planSnapshotFrom(result: ShokuseiPlResult, byMonth: { month: string; lines: PlLines }[]): PlPlanSnapshot {
  const w = result.wallet;
  const lines: PlLines = {
    budget: result.actual.budget,
    internalSales: result.actual.internalSales,
    agencySales: result.agency?.plan ?? 0,
    laborCost: w.usedBreakdown.labor + w.committedBreakdown.labor,
    staffLaborCost: w.usedBreakdown.staff + w.committedBreakdown.staff,
    internalOrders: w.usedBreakdown.orders + w.committedBreakdown.orders,
    externalSpend: w.usedBreakdown.external + w.committedBreakdown.external,
  };
  const months = byMonth.map((m) => ({ month: m.month, lines: linesOf(m.lines) }));
  if (!monthsMatchTotal(lines, months, LINE_KEYS)) throw new Error("planSnapshotFrom: monthly plan does not add up to the period plan");
  return {
    version: 4,
    agencySalaryShare: result.agency?.planHasSalaryShare ?? false,
    lines,
    byCompany: result.byCompany.map((c: CompanyPl) => ({ companyId: c.companyId, lines: linesOf(c) })),
    byMonth: months,
  };
}

/** 月別の各行の合計が期の行と一致するか。 */
function monthsMatchTotal(lines: PlPlanLines, byMonth: readonly { lines: PlPlanLines }[], keys: readonly (keyof PlLines)[]): boolean {
  return keys.every((k) => byMonth.reduce((s, m) => s + (m.lines[k] ?? 0), 0) === (lines[k] ?? 0));
}

const LINE_KEYS = [
  "budget",
  "internalSales",
  "agencySales",
  "laborCost",
  "staffLaborCost",
  "internalOrders",
  "externalSpend",
] as const satisfies readonly (keyof PlLines)[];
/** version 3 が持つ行。 */
const V3_LINE_KEYS = ["budget", "internalSales", "laborCost", "staffLaborCost", "internalOrders", "externalSpend"] as const satisfies readonly (keyof PlLines)[];
/** version 1・2 が持つ行。 */
const LEGACY_LINE_KEYS = ["budget", "internalSales", "laborCost", "internalOrders", "externalSpend"] as const satisfies readonly (keyof PlLines)[];

function hasLines<K extends string>(v: unknown, keys: readonly K[]): v is Record<K, number> {
  if (typeof v !== "object" || v === null) return false;
  return keys.every((k) => Object.hasOwn(v, k) && Number.isSafeInteger((v as Record<string, unknown>)[k]));
}

function isCompanyKey(v: unknown): v is CompanyKey {
  return v === NO_COMPANY || (typeof v === "number" && Number.isSafeInteger(v) && v > 0);
}

/** DB の jsonb を PlPlanSnapshot に。形が違えば null（壊れた計画を数字として出さない）。 */
export function parsePlanSnapshot(data: unknown): PlPlanSnapshot | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.version !== 1 && d.version !== 2 && d.version !== 3 && d.version !== 4) return null;
  const version = d.version;
  // version 4 は目標に給与の負担が入っているかを必ず持つ（無い・真偽でないものは壊れているとみなす）
  if (version === 4 && typeof d.agencySalaryShare !== "boolean") return null;
  const agencySalaryShare = version === 4 ? (d.agencySalaryShare as boolean) : false;
  const keys = version === 4 ? LINE_KEYS : version === 3 ? V3_LINE_KEYS : LEGACY_LINE_KEYS;
  const read = (v: unknown): PlPlanLines | null => {
    if (version === 4) return hasLines(v, LINE_KEYS) ? linesOf(v) : null;
    if (version === 3) return hasLines(v, V3_LINE_KEYS) ? v3LinesOf(v) : null;
    return hasLines(v, LEGACY_LINE_KEYS) ? legacyLinesOf(v) : null;
  };
  const lines = read(d.lines);
  if (lines === null || !Array.isArray(d.byCompany)) return null;
  const byCompany: PlPlanSnapshot["byCompany"] = [];
  for (const c of d.byCompany) {
    if (typeof c !== "object" || c === null) return null;
    const cc = c as Record<string, unknown>;
    const cl = read(cc.lines);
    if (!isCompanyKey(cc.companyId) || cl === null) return null;
    byCompany.push({ companyId: cc.companyId, lines: cl });
  }
  if (version === 1) return { version: 1, agencySalaryShare, lines, byCompany, byMonth: null };
  if (!Array.isArray(d.byMonth)) return null;
  const byMonth: { month: string; lines: PlPlanLines }[] = [];
  for (const m of d.byMonth) {
    if (typeof m !== "object" || m === null) return null;
    const mm = m as Record<string, unknown>;
    const ml = read(mm.lines);
    if (!isMonthKey(mm.month) || ml === null) return null;
    byMonth.push({ month: mm.month, lines: ml });
  }
  if (!monthsMatchTotal(lines, byMonth, keys)) return null;
  return { version, agencySalaryShare, lines, byCompany, byMonth };
}

/** 計画の行を PL（収入・支出・利益）に。 */
export function planResult(snapshot: PlPlanSnapshot): PlPlanResult {
  return planPl(snapshot.lines);
}

/**
 * 計画のその行を実績と比べてよいか。
 * - 代行売上を持たない確定（agencySales = null）は代行売上の差を出さない（目標が無い）。収入の計・利益は比べる（そのころ代行は 0）
 * - 社員以外の人件費を分けていない確定（staffLaborCost = null）は、社員以外の人件費（目標なし）と社外支出（目標にその分が入っている）の差を出さない。支出の計・利益は比べられる
 */
export function planLineComparable(plan: PlPlanLines, key: string): boolean {
  if (key === "agencySales") return plan.agencySales !== null;
  if (plan.staffLaborCost !== null) return true;
  return key !== "staffLaborCost" && key !== "externalSpend";
}

/** 差 = 実績 − 計画。計画が無ければ null。 */
export function diff(actual: number, plan: number | null): number | null {
  return plan === null ? null : actual - plan;
}
