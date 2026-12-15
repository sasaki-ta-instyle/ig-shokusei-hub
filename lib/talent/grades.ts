/**
 * グレード表（純関数）。段の並びは目標シート（ig-goal-sheet の lib/types.ts の GRADE_TABLE）と同じ。
 * 月給は「そのグレードの目安」で、報酬の入力欄の初期値に使うだけ（実際の報酬は compensation_records）。
 *
 * 目安の月給は「5.5%刻み版」のグレード表（cpc.instyle.group/html/ig_grade-table_20261213.html）に合わせる。
 * - 2027-03-31 までは今の表（GRADE_TABLE_2026）のまま
 * - 2027-04-01 からは、e' の 330,000 を起点に「1 段上がるごとに ×1.055、1 年ごとに ×1.055」で出し、1,000 円で丸める
 *   （ベースアップも昇格 1 段も 5.5%。昇格しない人は毎年 4 月に 5.5%、10 月に昇格した人は 1 段で約 5.5%、
 *   4 月に昇格した人はベースアップ＋1 段で約 11%）。年収は月給の 12 倍
 * 表を変えるときは、ここの定数（起点・率・切り替え日）と GRADE_TABLE_2026 だけを直す。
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

/** 2027-03-31 までの目安の月給（円、2026.4 の表）。I は無し。 */
const GRADE_TABLE_2026: ReadonlyMap<string, number> = new Map([
  ["N", 1_170_000], ["N'", 1_110_000], ["n", 1_055_000], ["n'", 1_000_000],
  ["S", 950_000], ["S'", 900_000], ["s", 845_000], ["s'", 800_000],
  ["T", 740_000], ["T'", 700_000], ["t", 650_000], ["t'", 600_000],
  ["Y", 580_000], ["Y'", 550_000], ["y", 525_000], ["y'", 500_000],
  ["L", 475_000], ["L'", 450_000], ["l", 420_000], ["l'", 400_000],
  ["E", 385_000], ["E'", 370_000], ["e", 350_000], ["e'", 330_000],
]);

/** 5.5%刻み版の表に切り替わる日。 */
export const STEP_TABLE_FROM = "2027-04-01";
/** 起点（2026.4 の e' の月給）。 */
const STEP_BASE_SALARY = 330_000;
/** ベースアップ（1 年）と 1 段の差の率。 */
const STEP_RATE = 1.055;
/** 起点の年度。 */
const STEP_BASE_YEAR = 2026;

const RANK = new Map(GRADES.map((g, i) => [g.key, GRADES.length - i]));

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

/** e' を 0 として、何段上か。I と知らないグレードは null。 */
function stepOf(grade: string): number | null {
  if (!RANK.has(grade) || isPayUndisclosed(grade)) return null;
  return GRADES.length - 1 - GRADES.findIndex((g) => g.key === grade);
}

/** 年度（4 月始まり）。onDate は YYYY-MM-DD。 */
function fiscalYearOf(onDate: string): number {
  const [y, m] = onDate.split("-").map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m)) throw new Error(`fiscalYearOf: bad date ${onDate}`);
  return m >= 4 ? y : y - 1;
}

/** onDate に効いている目安の月給（円）。I と知らないグレードは null。 */
export function gradeMonthlySalary(grade: string, onDate: string): number | null {
  const step = stepOf(grade);
  if (step === null) return null;
  if (onDate < STEP_TABLE_FROM) return GRADE_TABLE_2026.get(grade) ?? null;
  const exponent = step + fiscalYearOf(onDate) - STEP_BASE_YEAR;
  return Math.round((STEP_BASE_SALARY * STEP_RATE ** exponent) / 1000) * 1000;
}
