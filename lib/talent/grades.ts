/**
 * グレード表（純関数）。段の並びは目標シート（ig-goal-sheet の lib/types.ts の GRADE_TABLE）と同じ。
 * 月給は「そのグレードの目安」で、報酬の入力欄の初期値と目標シートのグレード表に使うだけ（実際の報酬は compensation_records）。
 *
 * 目安の月給は、グレード表の資料（cpc.instyle.group/html/ig_grade-table_20261213.html#11「別紙 表 現行案」）の数字そのまま。
 * - 年度（4 月始まり）ごとの表を持つ。年度の途中も 4 月の額のまま
 * - 表の最初の年度（2026）より前はその年度の表、最後の年度（2030）より後は最後の年度の表を使う
 * - 年収は月給の 12 倍
 * 表を変えるときは SALARY_TABLE だけを直す。
 */

export type GradeInfo = {
  key: string;
  /** 段（I / N / S / T / Y / L / E）。 */
  tier: string;
  /** 月収・年収を明かさず、ボーナスも出ないグレード（I）。人のページの月収・年収・前回ボーナスは記録の有無にかかわらず一律「-」。 */
  payUndisclosed?: true;
};

/** 高い順の 25 グレード。 */
export const GRADES: readonly GradeInfo[] = [
  { key: "I", tier: "I", payUndisclosed: true },
  { key: "N", tier: "N" },
  { key: "N'", tier: "N" },
  { key: "n", tier: "N" },
  { key: "n'", tier: "N" },
  { key: "S", tier: "S" },
  { key: "S'", tier: "S" },
  { key: "s", tier: "S" },
  { key: "s'", tier: "S" },
  { key: "T", tier: "T" },
  { key: "T'", tier: "T" },
  { key: "t", tier: "T" },
  { key: "t'", tier: "T" },
  { key: "Y", tier: "Y" },
  { key: "Y'", tier: "Y" },
  { key: "y", tier: "Y" },
  { key: "y'", tier: "Y" },
  { key: "L", tier: "L" },
  { key: "L'", tier: "L" },
  { key: "l", tier: "L" },
  { key: "l'", tier: "L" },
  { key: "E", tier: "E" },
  { key: "E'", tier: "E" },
  { key: "e", tier: "E" },
  { key: "e'", tier: "E" },
];

/** 年度 → グレード → 目安の月給（円）。I は無し。資料「別紙 表 現行案」の 2026.4〜2030.4。 */
const SALARY_TABLE: ReadonlyMap<number, ReadonlyMap<string, number>> = new Map([
  [2026, new Map([["N", 1_170_000], ["N'", 1_110_000], ["n", 1_055_000], ["n'", 1_000_000], ["S", 950_000], ["S'", 900_000], ["s", 845_000], ["s'", 800_000], ["T", 740_000], ["T'", 700_000], ["t", 650_000], ["t'", 600_000], ["Y", 580_000], ["Y'", 550_000], ["y", 525_000], ["y'", 500_000], ["L", 475_000], ["L'", 450_000], ["l", 420_000], ["l'", 400_000], ["E", 385_000], ["E'", 370_000], ["e", 350_000], ["e'", 330_000]])],
  [2027, new Map([["N", 1_260_000], ["N'", 1_200_000], ["n", 1_150_000], ["n'", 1_110_000], ["S", 1_050_000], ["S'", 1_000_000], ["s", 950_000], ["s'", 900_000], ["T", 850_000], ["T'", 800_000], ["t", 750_000], ["t'", 700_000], ["Y", 650_000], ["Y'", 600_000], ["y", 580_000], ["y'", 550_000], ["L", 525_000], ["L'", 500_000], ["l", 475_000], ["l'", 450_000], ["E", 420_000], ["E'", 400_000], ["e", 385_000], ["e'", 370_000]])],
  [2028, new Map([["N", 1_370_000], ["N'", 1_300_000], ["n", 1_250_000], ["n'", 1_200_000], ["S", 1_150_000], ["S'", 1_100_000], ["s", 1_050_000], ["s'", 1_000_000], ["T", 950_000], ["T'", 900_000], ["t", 850_000], ["t'", 800_000], ["Y", 750_000], ["Y'", 700_000], ["y", 650_000], ["y'", 600_000], ["L", 580_000], ["L'", 550_000], ["l", 525_000], ["l'", 500_000], ["E", 475_000], ["E'", 450_000], ["e", 420_000], ["e'", 400_000]])],
  [2029, new Map([["N", 1_470_000], ["N'", 1_400_000], ["n", 1_350_000], ["n'", 1_300_000], ["S", 1_250_000], ["S'", 1_200_000], ["s", 1_150_000], ["s'", 1_100_000], ["T", 1_050_000], ["T'", 1_000_000], ["t", 950_000], ["t'", 900_000], ["Y", 850_000], ["Y'", 800_000], ["y", 750_000], ["y'", 700_000], ["L", 650_000], ["L'", 600_000], ["l", 580_000], ["l'", 550_000], ["E", 525_000], ["E'", 500_000], ["e", 475_000], ["e'", 450_000]])],
  [2030, new Map([["N", 1_580_000], ["N'", 1_500_000], ["n", 1_450_000], ["n'", 1_400_000], ["S", 1_350_000], ["S'", 1_300_000], ["s", 1_250_000], ["s'", 1_200_000], ["T", 1_150_000], ["T'", 1_100_000], ["t", 1_050_000], ["t'", 1_000_000], ["Y", 950_000], ["Y'", 900_000], ["y", 850_000], ["y'", 800_000], ["L", 750_000], ["L'", 700_000], ["l", 650_000], ["l'", 600_000], ["E", 580_000], ["E'", 550_000], ["e", 525_000], ["e'", 500_000]])],
]);
const FIRST_YEAR = Math.min(...SALARY_TABLE.keys());
const LAST_YEAR = Math.max(...SALARY_TABLE.keys());

const RANK = new Map(GRADES.map((g, i) => [g.key, GRADES.length - i]));

const TIER = new Map(GRADES.map((g) => [g.key, g.tier]));

/** グレードの段（I / N / S / T / Y / L / E）。知らないグレードは null。 */
export function gradeTier(grade: string): string | null {
  return TIER.get(grade) ?? null;
}

export function isGrade(v: unknown): v is string {
  return typeof v === "string" && RANK.has(v);
}

/** a が b より高いグレードなら正、低いなら負、同じなら 0。知らないグレードは例外（保存前に isGrade で弾く）。 */
export function compareGrades(a: string, b: string): number {
  const ra = RANK.get(a);
  const rb = RANK.get(b);
  if (ra === undefined || rb === undefined) throw new Error(`compareGrades: unknown grade ${ra === undefined ? a : b}`);
  return ra - rb;
}

/** 月収・年収を明かさず、ボーナスも出ないグレードか（I）。知らないグレード・null は false。 */
export function isPayUndisclosed(grade: string | null): boolean {
  return grade !== null && GRADES.find((g) => g.key === grade)?.payUndisclosed === true;
}

/** 年度（4 月始まり）。onDate は YYYY-MM-DD。 */
function fiscalYearOf(onDate: string): number {
  const [y, m] = onDate.split("-").map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m)) throw new Error(`fiscalYearOf: bad date ${onDate}`);
  return m >= 4 ? y : y - 1;
}

/** onDate に効いている目安の月給（円）。I と知らないグレードは null。 */
export function gradeMonthlySalary(grade: string, onDate: string): number | null {
  if (!RANK.has(grade) || isPayUndisclosed(grade)) return null;
  const year = Math.min(Math.max(fiscalYearOf(onDate), FIRST_YEAR), LAST_YEAR);
  return SALARY_TABLE.get(year)?.get(grade) ?? null;
}
