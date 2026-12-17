/**
 * 目標シートの計算（純関数）。目標シート（ig-goal-sheet-2026-10-v2）の PromotionForm / BonusForm / PdfDocument の式と数をそのまま移したもの。
 * - 昇格・昇給：②〜⑦ の合計。① VALUE評価（360度評価の他者評価の平均。111問中78問以上）がゲートで、通過かつ 11pt 以上で対象。
 *   ① の値はシートに書かず、職制ハブの 360度評価から出す（lib/goals/value-score.ts）。管理者が直した値があればそちらを使う
 * - ボーナス：Phase 1（財務ゲート ①〜③）が 3 未満なら 0。通れば (Phase 1 + Phase 2) × 11万円。
 *   直属上司が不在なら ⑥ はブランク（0）、⑪ を重み 2 倍。不在かはシートに書かず、上長の登録から出す（lib/goals/eligibility.ts）
 * - その期が評価の対象外（入社日から出す。lib/goals/eligibility.ts）なら、昇格は「対象外」、ボーナスはポイントなし・0 円。
 *   シートは書けるまま（目標は書ける）。変わるのは判定と支給額だけ
 */
import { tenure } from "@/lib/talent/history";
import { isValueOverride, R360_QUESTION_COUNT, type Bonus, type Promotion } from "./sheet";

export { R360_QUESTION_COUNT };
/** ① VALUE評価のゲート：360度評価（他者評価の平均）が 111 問中この数以上。 */
export const PROMOTION_GATE_YES = 78;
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
  /** その期は評価の対象外（入社日から出す）。合計は出すが判定しない。 */
  | { kind: "notEvaluated"; total: number }
  /** ゲート通過・11pt 以上：昇格・昇給対象。 */
  | { kind: "eligible"; total: number }
  /** 360度評価が 78 問未満：昇格不可。 */
  | { kind: "gateFailed"; total: number }
  /** ゲート通過か値なしで、11pt に届かない（あと remaining pt）。 */
  | { kind: "short"; total: number; remaining: number }
  /** 360度評価の値が無い（締めた期が無い・見られない）で 11pt 以上。 */
  | { kind: "gateUnknown"; total: number };

/**
 * ① VALUE評価（ゲート）。score = 使う値（effectiveValueScore。値が無い・見る人が 360度評価を見られないときは null）。
 * known = 値がある、pass = 78 以上。null は通過にも不可にもしない（見られない人に結果を漏らさない）。
 */
export function promotionGate(score: number | null): { known: boolean; pass: boolean } {
  if (score === null || !Number.isFinite(score)) return { known: false, pass: false };
  return { known: true, pass: score >= PROMOTION_GATE_YES };
}

/** 管理者が直した値（数）。直していない・形が違うなら null。 */
export function valueOverrideOf(p: Pick<Promotion, "valueOverride">): number | null {
  const v = p.valueOverride.trim();
  return v !== "" && isValueOverride(v) ? Number(v) : null;
}

/** ① VALUE評価に使う値：管理者が直した値があればそれ、無ければ 360度評価から出した値（auto。無ければ null）。 */
export function effectiveValueScore(auto: number | null, p: Pick<Promotion, "valueOverride">): number | null {
  return valueOverrideOf(p) ?? auto;
}

/**
 * 直した値と理由はそろって入れる（保存のときに確かめる）。片方だけなら理由を返す。
 * 理由の無い値は誰がなぜ直したかを残せず、値の無い理由は意味を持たないので、どちらも保存しない。
 */
export function valueOverrideError(p: Pick<Promotion, "valueOverride" | "valueOverrideNote">): string | null {
  const hasValue = p.valueOverride.trim() !== "";
  const hasNote = p.valueOverrideNote.trim() !== "";
  if (hasValue && !hasNote) return "① VALUE評価を直すときは理由を入れてください";
  if (!hasValue && hasNote) return "① VALUE評価の理由だけは保存できません。直した値も入れてください";
  return null;
}

/** 360度評価の値の書き方（「75 / 111」。整数はそのまま、ほかは小数 1 桁）。 */
export function formatValueScore(n: number): string {
  return `${Number.isInteger(n) ? String(n) : n.toFixed(1)} / ${R360_QUESTION_COUNT}`;
}

/** 360度評価から出した値（その期の締めた 360度評価の、他者評価の平均。lib/goals/value-score.ts）。 */
export type AutoValueScore = {
  /** 他者評価の平均（結果の画面と同じく小数 1 桁に丸めた値。0〜111）。 */
  score: number;
  /** 提出した他者の人数。 */
  peerCount: number;
  /** 使った 360度評価の期（結果のページ /360/results/[cycleId]/[memberId] へのリンクに使う）。 */
  cycleId: number;
};

/**
 * 見る人に出す ① の材料。visible = 見る人がその人の 360度評価の結果を見られる（canViewR360）。
 * 見られない人には値も直した値も出さず、ゲートは「値なし」として判定する（通過・不可を漏らさない）。
 */
export type ValueScoreView = { visible: false } | { visible: true; auto: AutoValueScore | null };

/** 見る人にとっての ① の値（見られない・無いなら null）。 */
export function visibleValueScore(view: ValueScoreView, p: Pick<Promotion, "valueOverride">): number | null {
  return view.visible ? effectiveValueScore(view.auto?.score ?? null, p) : null;
}

/**
 * score = ① に使う値（effectiveValueScore。見られない・無いなら null）。tenure は tenurePoint の値。
 * evaluated = その期に評価するか（lib/goals/eligibility.ts の goalEligibility）。false なら対象外、null（判定できない）は対象として判定する。
 */
export function promotionJudgement(p: Promotion, tenure: 0 | 1 | null, score: number | null, evaluated: boolean | null): PromotionJudgement {
  const total = promotionTotal(p, tenure);
  if (evaluated === false) return { kind: "notEvaluated", total };
  const gate = promotionGate(score);
  if (gate.pass && total >= PROMOTION_MIN_POINTS) return { kind: "eligible", total };
  if (gate.known && !gate.pass) return { kind: "gateFailed", total };
  if (total < PROMOTION_MIN_POINTS) return { kind: "short", total, remaining: PROMOTION_MIN_POINTS - total };
  return { kind: "gateUnknown", total };
}

/** 判定の一文（元のシートの文言）。 */
export function promotionJudgementText(j: PromotionJudgement): string {
  switch (j.kind) {
    case "notEvaluated":
      return "この期は評価の対象外です";
    case "eligible":
      return "昇格・昇給対象（11pt以上 ＋ ゲート通過）";
    case "gateFailed":
      return `昇格不可（360度評価が${PROMOTION_GATE_YES}問未満）`;
    case "short":
      return `昇格・昇給には合計11pt以上が必要です（あと${j.remaining}pt）`;
    case "gateUnknown":
      return "360度評価を締めると判定します";
  }
}

/** 一覧（上長会）に出す短い判定：対象 / 不可 / あと◯pt / 360待ち / 対象外。 */
export function promotionJudgementShort(j: PromotionJudgement): string {
  switch (j.kind) {
    case "notEvaluated":
      return "対象外";
    case "eligible":
      return "対象";
    case "gateFailed":
      return "不可";
    case "short":
      return `あと${j.remaining}pt`;
    case "gateUnknown":
      return "360待ち";
  }
}

export type BonusScore = {
  /** その期に評価するか（evaluated が false のときだけ false）。false ならポイントなし・0 円。 */
  evaluated: boolean;
  phase1: number;
  phase1Pass: boolean;
  /** ⑥（上司不在なら 0）。 */
  supervisorPoints: number;
  /** ⑪（上司不在なら 2 倍）。 */
  mgmtPoints: number;
  phase2: number;
  /** 獲得ポイント（Phase 1 + Phase 2）。Phase 1 を通らない・評価の対象外なら null（「—」）。 */
  points: number | null;
  /** 支給額（円）。Phase 1 を通らない・評価の対象外なら 0。 */
  amount: number;
};

/** ボーナスの計算に使うシートの外の値（どちらも保存せず、開くたびに出す。lib/goals/eligibility.ts）。 */
export type BonusContext = {
  /** 直属上司が不在（上長の登録が無い・上長がアーカイブ済み）。 */
  noSupervisor: boolean;
  /** その期に評価するか（goalEligibility）。false は対象外、null（入社日・グレードが未登録）は対象として数える。 */
  evaluated: boolean | null;
};

export function bonusScore(b: Bonus, ctx: BonusContext): BonusScore {
  const evaluated = ctx.evaluated !== false;
  const phase1 = b.canAfford + b.hasProfit + b.futureProfit;
  const supervisorPoints = ctx.noSupervisor ? 0 : b.supervisorEval;
  const mgmtPoints = b.mgmtEval * (ctx.noSupervisor ? 2 : 1);
  const phase2 =
    b.deptKpiAchieved + b.personalKpiAchieved + supervisorPoints + b.valueEval + b.reproducibility + b.roleAchievement + b.difficulty + mgmtPoints;
  const phase1Pass = phase1 >= BONUS_GATE_POINTS;
  const total = phase1 + phase2;
  const paid = evaluated && phase1Pass;
  return {
    evaluated,
    phase1,
    phase1Pass,
    supervisorPoints,
    mgmtPoints,
    phase2,
    points: paid ? total : null,
    amount: paid ? total * BONUS_YEN_PER_POINT : 0,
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
