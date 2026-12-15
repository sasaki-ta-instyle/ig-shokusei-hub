/**
 * 360度評価の設問（111 問・8 区分・はい = 1 点）。中身は lib/r360/questions.data.ts（`pnpm questions` = scripts/build-questions.mjs が
 * 正本 ig-360-questions/360度_設問111_v2.md から生成。手で直さない）。点数の計算は lib/r360/score.ts。ここは型と引き方だけ。
 */
import { FREE_TEXT_PROMPTS, QUESTIONS, SECTIONS } from "./questions.data";

export type Section = {
  /** 1〜8。 */
  no: number;
  /** I〜VIII。 */
  roman: string;
  title: string;
  count: number;
  /** この区分の最初と最後の設問番号。 */
  from: number;
  to: number;
};

export type Question = {
  /** 1〜111。 */
  no: number;
  /** 区分の no（1〜8）。 */
  section: number;
  /** 設問（はい／いいえで答える文）。 */
  question: string;
  /** 西村案の項目（元の言い方）。 */
  original: string;
  /** はいの目安。 */
  criterion: string;
  /** 観察のポイント。 */
  observation: string;
  /** 根拠（社内資料の出典）。 */
  source: string;
  /** 攻略本（伸ばすための本）。「—」は該当なし。 */
  book: string;
};

export { FREE_TEXT_PROMPTS, QUESTIONS, SECTIONS };

export const QUESTION_COUNT = 111;
/** 満点。 */
export const MAX_SCORE = QUESTION_COUNT;

export function isQuestionNo(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= QUESTION_COUNT;
}

export function sectionOf(questionNo: number): Section {
  const s = SECTIONS.find((x) => questionNo >= x.from && questionNo <= x.to);
  if (!s) throw new Error(`unknown question no: ${questionNo}`);
  return s;
}
