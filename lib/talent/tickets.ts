/**
 * フレックス・テレワークチケット（純関数）：ひと月に持てる枚数。グレードで決まる（' の有無は同じ枚数）。
 * 指標 flex_ticket_count / telework_ticket_count（月ごと・◯/◯）の分母に使う（lib/talent/metric-totals.ts）。
 */

/** グレード（' を除いた形）→ ひと月の枚数。 */
const TICKETS_BY_GRADE: ReadonlyMap<string, number> = new Map([
  ["N", 11], ["n", 10],
  ["S", 9], ["s", 8],
  ["T", 7], ["t", 6],
  ["Y", 5], ["y", 4],
  ["L", 3], ["l", 2],
  ["E", 1], ["e", 0],
]);

/** グレードのひと月の枚数。グレードが無い・表に無い（I など）は null。 */
export function monthlyTickets(grade: string | null): number | null {
  if (grade === null) return null;
  return TICKETS_BY_GRADE.get(grade.replace(/'$/, "")) ?? null;
}
