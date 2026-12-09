/**
 * グレード表（純関数）。正本は目標シート（ig-goal-sheet の lib/types.ts の GRADE_TABLE）。
 * 並びは高い順。月給は「そのグレードの目安」で、報酬の入力欄の初期値に使うだけ（実際の報酬は compensation_records）。
 */

export type GradeInfo = {
  key: string;
  /** 段（I / N / S / T / Y / L / E）。 */
  tier: string;
  /** 目安の月給（円）。I は無し。 */
  monthlySalary: number | null;
  /** 月収・年収を明かさず、ボーナスも出ないグレード（I）。人のページの月収・年収・前回ボーナスは記録の有無にかかわらず一律「-」。 */
  payUndisclosed?: true;
};

/** 高い順の 25 グレード。 */
export const GRADES: readonly GradeInfo[] = [
  { key: "I", tier: "I", monthlySalary: null, payUndisclosed: true },
  { key: "N", tier: "N", monthlySalary: 1_170_000 },
  { key: "N'", tier: "N", monthlySalary: 1_110_000 },
  { key: "n", tier: "N", monthlySalary: 1_055_000 },
  { key: "n'", tier: "N", monthlySalary: 1_000_000 },
  { key: "S", tier: "S", monthlySalary: 950_000 },
  { key: "S'", tier: "S", monthlySalary: 900_000 },
  { key: "s", tier: "S", monthlySalary: 845_000 },
  { key: "s'", tier: "S", monthlySalary: 800_000 },
  { key: "T", tier: "T", monthlySalary: 740_000 },
  { key: "T'", tier: "T", monthlySalary: 700_000 },
  { key: "t", tier: "T", monthlySalary: 650_000 },
  { key: "t'", tier: "T", monthlySalary: 600_000 },
  { key: "Y", tier: "Y", monthlySalary: 580_000 },
  { key: "Y'", tier: "Y", monthlySalary: 550_000 },
  { key: "y", tier: "Y", monthlySalary: 525_000 },
  { key: "y'", tier: "Y", monthlySalary: 500_000 },
  { key: "L", tier: "L", monthlySalary: 475_000 },
  { key: "L'", tier: "L", monthlySalary: 450_000 },
  { key: "l", tier: "L", monthlySalary: 420_000 },
  { key: "l'", tier: "L", monthlySalary: 400_000 },
  { key: "E", tier: "E", monthlySalary: 385_000 },
  { key: "E'", tier: "E", monthlySalary: 370_000 },
  { key: "e", tier: "E", monthlySalary: 350_000 },
  { key: "e'", tier: "E", monthlySalary: 330_000 },
];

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

/** 目安の月給（円）。I と知らないグレードは null。 */
export function gradeMonthlySalary(grade: string): number | null {
  return GRADES.find((g) => g.key === grade)?.monthlySalary ?? null;
}
