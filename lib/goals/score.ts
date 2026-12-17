/**
 * 目標シートの計算（純関数）。目標シート（ig-goal-sheet-2026-10-v2）の PromotionForm / BonusForm / PdfDocument の式と数をそのまま移したもの。
 * - 昇格・昇給：②〜⑦ の合計。360度スコア 3.50 以上（ゲート）かつ 11pt 以上で対象
 * - ボーナス：Phase 1（財務ゲート ①〜③）が 3 未満なら 0。通れば (Phase 1 + Phase 2) × 11万円。
 *   直属上司が不在なら ⑥ はブランク（0）、⑪ を重み 2 倍
 */
import { tenure } from "@/lib/talent/history";
import type { Bonus, Promotion } from "./sheet";

export const PROMOTION_GATE_SCORE = 3.5;
export const PROMOTION_MIN_POINTS = 11;
export const BONUS_GATE_POINTS = 3;
export const BONUS_YEN_PER_POINT = 110_000;

/**
 * ② 在籍期間：期の終わりの日に入社から 1 年たっていれば 1pt、たっていなければ 0pt。
 * 手で選ばず入社日から出す。入社日が無ければ null（合計では 0pt として数える）。
 */
export type TenurePointValue = 0 | 1 | null;

export function tenurePoint(hireDate: string | null, periodEnd: string): TenurePointValue {
  if (!hireDate) return null;
  const t = tenure(hireDate, periodEnd);
  return t !== null && t.years >= 1 ? 1 : 0;
}

/** 合計ポイント（②〜⑦）。tenure は tenurePoint の値（null は 0pt）。 */
export function promotionTotal(p: Promotion, tenure: 0 | 1 | null): number {
  return (tenure ?? 0) + p.deptGrowthPoint + p.personalKpiPoint + p.supervisorPoint + p.mgmtPoint + p.nurturingPoint;
}

export type PromotionJudgement =
  /** ゲート通過・11pt 以上：昇格・昇給対象。 */
  | { kind: "eligible"; total: number }
  /** 360度スコアが 3.50 未満：昇格不可。 */
  | { kind: "gateFailed"; total: number }
  /** ゲート通過か未入力で、11pt に届かない（あと remaining pt）。 */
  | { kind: "short"; total: number; remaining: number }
  /** スコア未入力で 11pt 以上（元のシートでは何も出ない状態）。 */
  | { kind: "gateUnknown"; total: number };

/** ① VALUE評価（ゲート）。known = スコアが入っている、pass = 3.50 以上。 */
export function promotionGate(p: Promotion): { known: boolean; pass: boolean } {
  const known = p.valueScore !== "";
  const n = parseFloat(p.valueScore);
  return { known, pass: known && !Number.isNaN(n) && n >= PROMOTION_GATE_SCORE };
}

export function promotionJudgement(p: Promotion, tenure: 0 | 1 | null): PromotionJudgement {
  const total = promotionTotal(p, tenure);
  const gate = promotionGate(p);
  if (gate.pass && total >= PROMOTION_MIN_POINTS) return { kind: "eligible", total };
  if (gate.known && !gate.pass) return { kind: "gateFailed", total };
  if (total < PROMOTION_MIN_POINTS) return { kind: "short", total, remaining: PROMOTION_MIN_POINTS - total };
  return { kind: "gateUnknown", total };
}

/** 判定の一文（元のシートの文言）。 */
export function promotionJudgementText(j: PromotionJudgement): string {
  switch (j.kind) {
    case "eligible":
      return "昇格・昇給対象（11pt以上 ＋ ゲート通過）";
    case "gateFailed":
      return "昇格不可（VALUEスコアが3.50未満）";
    case "short":
      return `昇格・昇給には合計11pt以上が必要です（あと${j.remaining}pt）`;
    case "gateUnknown":
      return "360度スコアを入れると判定します";
  }
}

/** 一覧（上長会）に出す短い判定：対象 / 不可 / あと◯pt / スコア待ち。 */
export function promotionJudgementShort(j: PromotionJudgement): string {
  switch (j.kind) {
    case "eligible":
      return "対象";
    case "gateFailed":
      return "不可";
    case "short":
      return `あと${j.remaining}pt`;
    case "gateUnknown":
      return "スコア待ち";
  }
}

export type BonusScore = {
  phase1: number;
  phase1Pass: boolean;
  /** ⑥（上司不在なら 0）。 */
  supervisorPoints: number;
  /** ⑪（上司不在なら 2 倍）。 */
  mgmtPoints: number;
  phase2: number;
  /** 獲得ポイント（Phase 1 + Phase 2）。Phase 1 を通らなければ null（「—」）。 */
  points: number | null;
  /** 支給額（円）。Phase 1 を通らなければ 0。 */
  amount: number;
};

export function bonusScore(b: Bonus): BonusScore {
  const phase1 = b.canAfford + b.hasProfit + b.futureProfit;
  const supervisorPoints = b.noSupervisor ? 0 : b.supervisorEval;
  const mgmtPoints = b.mgmtEval * (b.noSupervisor ? 2 : 1);
  const phase2 =
    b.deptKpiAchieved + b.personalKpiAchieved + supervisorPoints + b.valueEval + b.reproducibility + b.roleAchievement + b.difficulty + mgmtPoints;
  const phase1Pass = phase1 >= BONUS_GATE_POINTS;
  const total = phase1 + phase2;
  return {
    phase1,
    phase1Pass,
    supervisorPoints,
    mgmtPoints,
    phase2,
    points: phase1Pass ? total : null,
    amount: phase1Pass ? total * BONUS_YEN_PER_POINT : 0,
  };
}

/**
 * 前年同期比（%）：今の期の利益と、12 か月前に始まった期の利益を比べる。
 * 前年が無い・前年の利益が 0 以下なら null（割合にならない）。
 */
export function growthPct(current: number, lastYear: number | null): number | null {
  if (lastYear === null || lastYear <= 0) return null;
  return ((current - lastYear) / lastYear) * 100;
}

/**
 * ③ 所属部署の成長度の目安：前年同期比を点の帯（成長なし / 〜+11%未満 / 〜+22%未満 / 〜+33%未満 / +33%以上 → 1〜5）に当てる。
 * 割合が出せなければ null。点を決めるのは人（目安として出すだけ）。
 */
export function growthBand(pct: number | null): 1 | 2 | 3 | 4 | 5 | null {
  if (pct === null || !Number.isFinite(pct)) return null;
  if (pct <= 0) return 1;
  if (pct < 11) return 2;
  if (pct < 22) return 3;
  if (pct < 33) return 4;
  return 5;
}

/** 期初の目標の利益と今の実績の利益の比べ。目標（確定した計画）が無ければ noPlan。 */
export type PlanAchievement = "achieved" | "missed" | "noPlan";

export function planAchievement(planProfit: number | null, actualProfit: number): PlanAchievement {
  if (planProfit === null) return "noPlan";
  return actualProfit >= planProfit ? "achieved" : "missed";
}
