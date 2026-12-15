/**
 * 点数の計算（純関数）。はい = 1 点・いいえ = 0 点。満点 111。テストは tests/r360.test.ts。
 * - 自己評価の点 = 本人の割り当て（self）の合計
 * - 他者評価の平均 = 提出済みの peer 割り当ての合計の平均（小数 1 桁は表示・反映のときに round1 で丸める）
 * 渡すのは提出済みの回答（111 問そろったもの）だけ。欠け・範囲外・重複は例外（黙って 0 点にしない）。
 */
import { QUESTION_COUNT, SECTIONS } from "./questions";

/**
 * 設問ごとの他者の内訳（はいの人数・気づきにくいところ）と他者の自由記述を出す最少人数。
 * 数えるのは「見ている人から見て誰の回答か分からない他者」（見ている人自身が評価者なら、その 1 件を引く）。
 * 他者が 1 人だと「はいの数 0/1・1/1」でその人の答えがそのまま分かる。上長 L・メンバー A・B の組で L が A の結果を見ると、
 * 他者 2 人のうち 1 人は L 自身なので、L の回答を引けば B の答えが分かる。どちらも 2 人未満として内訳を出さない（合計と区分の平均だけ）。
 */
export const MIN_PEERS_FOR_DETAIL = 2;

export type AnswerIn = { questionNo: number; value: number };
/** index 0 が設問 1。値は 0 か 1。 */
export type Sheet = readonly (0 | 1)[];

/** 回答の行を 111 問の並びにする。111 問そろっていなければ例外。 */
export function toSheet(rows: readonly AnswerIn[]): Sheet {
  const out: (0 | 1 | null)[] = Array.from({ length: QUESTION_COUNT }, () => null);
  for (const r of rows) {
    if (!Number.isInteger(r.questionNo) || r.questionNo < 1 || r.questionNo > QUESTION_COUNT) {
      throw new Error(`設問番号が範囲外です: ${r.questionNo}`);
    }
    if (r.value !== 0 && r.value !== 1) throw new Error(`回答は 0 か 1 です（設問 ${r.questionNo}: ${r.value}）`);
    if (out[r.questionNo - 1] !== null) throw new Error(`設問 ${r.questionNo} の回答が重複しています`);
    out[r.questionNo - 1] = r.value;
  }
  const missing = out.findIndex((v) => v === null);
  if (missing >= 0) throw new Error(`設問 ${missing + 1} が未回答です`);
  return out as (0 | 1)[];
}

export function sheetTotal(sheet: Sheet): number {
  return sheet.reduce<number>((a, v) => a + v, 0);
}

/** 区分ごとの小計（SECTIONS の順）。 */
export function sectionTotals(sheet: Sheet): number[] {
  return SECTIONS.map((s) => {
    let sum = 0;
    for (let no = s.from; no <= s.to; no++) sum += sheet[no - 1];
    return sum;
  });
}

/** 小数 1 桁に四捨五入（0.05 → 0.1）。浮動小数の誤差は先に 10 倍した値で吸収する。 */
export function round1(n: number): number {
  return Math.round(Number((n * 10).toFixed(6))) / 10;
}

function mean(xs: readonly number[]): number | null {
  return xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length;
}

export type ResultSummary = {
  /** 自己評価の合計（本人が未提出なら null）。 */
  selfScore: number | null;
  /** 他者評価の平均（丸める前。提出済みの peer が 0 件なら null）。 */
  peerAverage: number | null;
  /** 提出済みの peer の数（＝N）。 */
  peerCount: number;
  sections: { no: number; max: number; self: number | null; peerAverage: number | null }[];
  /** 見ている人から見て誰か分からない他者が MIN_PEERS_FOR_DETAIL 人未満で、設問ごとの内訳と自由記述を伏せているか。 */
  peerDetailHidden: boolean;
  /** 設問ごと：本人の回答と、他者のうち「はい」の人数（N 人中）。内訳を伏せているときは null。 */
  perQuestion: { no: number; self: 0 | 1 | null; peerYes: number | null }[];
  /** 本人は「はい」なのに、他者の過半数が「いいえ」の設問（内訳を伏せていないときだけ）。 */
  blindSpots: number[];
};

/**
 * knownPeers = peers のうち、見ている人が自分で書いたもの（0 か 1）。見ている人がいない計算（review_360 への反映）は 0。
 */
export function summarize(input: { self: Sheet | null; peers: readonly Sheet[]; knownPeers?: number }): ResultSummary {
  const { self, peers } = input;
  const knownPeers = input.knownPeers ?? 0;
  const peerCount = peers.length;
  if (!Number.isInteger(knownPeers) || knownPeers < 0 || knownPeers > peerCount) throw new Error(`knownPeers が範囲外です: ${knownPeers}`);
  const peerTotals = peers.map(sheetTotal);
  const peerSections = peers.map(sectionTotals);
  const selfSections = self ? sectionTotals(self) : null;
  const peerDetailHidden = peerCount > 0 && peerCount - knownPeers < MIN_PEERS_FOR_DETAIL;

  const perQuestion = Array.from({ length: QUESTION_COUNT }, (_, i) => ({
    no: i + 1,
    self: self ? self[i] : null,
    peerYes: peerDetailHidden ? null : peers.reduce((a, p) => a + p[i], 0),
  }));
  // 過半数が「いいえ」＝いいえの人数 > N / 2 ⇔ はいの人数 × 2 < N
  const blindSpots =
    self && peerCount > 0 && !peerDetailHidden
      ? perQuestion.filter((q) => q.self === 1 && q.peerYes !== null && q.peerYes * 2 < peerCount).map((q) => q.no)
      : [];

  return {
    selfScore: self ? sheetTotal(self) : null,
    peerAverage: mean(peerTotals),
    peerCount,
    peerDetailHidden,
    sections: SECTIONS.map((s, idx) => ({
      no: s.no,
      max: s.count,
      self: selfSections ? selfSections[idx] : null,
      peerAverage: mean(peerSections.map((ps) => ps[idx])),
    })),
    perQuestion,
    blindSpots,
  };
}
