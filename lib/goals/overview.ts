/**
 * 上長会の一覧（純関数）：選んだ期の、見られる人ごとの記入状況・360度評価・昇格・ボーナスを 1 行にまとめる。
 * 画面（/goals）と CSV（/goals/csv）は同じ行を使う。DB から人とシートを集めるのは lib/goals/data.ts の loadGoalOverview。
 * - 円（ボーナス支給額）は、その行の人の報酬を見られる（talent.viewCompensation）ときだけ。ほかは null（「—」）
 * - グレードは talent.viewGrade のときだけ（gradeVisible が false なら null）
 * - 360度評価（① VALUE評価の値）は、見る人がその行の人の 360度評価を見られる（canViewR360）ときだけ。
 *   見られない行は値も「直した値」かどうかも null にし、判定はゲートを値なしとして出す（通過・不可を漏らさない）
 * - 未記入の人も行に出す（数字は null）
 * - その期が評価の対象外の人（入社日・期の終わりの日のグレードから出す。lib/goals/eligibility.ts の goalEligibility）は、記入の有無にかかわらず判定を「対象外」、ボーナスのポイントを null・支給額を 0 にする
 * - 直属上司が不在（上長の登録が無い・アーカイブ済み）ならボーナスの ⑥ は 0、⑪ は 2 倍（シートと同じ bonusScore）
 * - 並びは職制の順（主な職制の sort_order。職制なしは最後）→ 名前
 */
import {
  bonusScore,
  formatValueScore,
  promotionJudgement,
  promotionJudgementShort,
  promotionTotal,
  tenurePoint,
  valueOverrideOf,
  visibleValueScore,
  type ValueScoreView,
} from "./score";
import { goalEligibility, type DirectSupervisor } from "./eligibility";
import type { GoalPeriod } from "./periods";
import type { GoalSheetData } from "./sheet";

export type GoalOverviewPerson = {
  id: number;
  name: string;
  shokuseiName: string | null;
  /** 主な職制の並び順。職制なしは null。 */
  shokuseiOrder: number | null;
  /** グレードを見られるか（talent.viewGrade）。 */
  gradeVisible: boolean;
  /** 見られない・未登録は null。 */
  grade: string | null;
  hireDate: string | null;
  /** 期の終わりの日のグレード（評価の対象の判定にだけ使い、行には出さない。未登録は null）。 */
  gradeAtPeriodEnd: string | null;
  /** 直属上司（null = 不在）。 */
  supervisor: DirectSupervisor;
  /** その人の報酬（円）を見られるか。 */
  compensation: boolean;
  /** 360度評価の値（見られないなら visible: false。値は読まない）。 */
  valueScore: ValueScoreView;
};

export type GoalOverviewSheet = { data: GoalSheetData; updatedAt: Date };

export type GoalOverviewRow = {
  memberId: number;
  name: string;
  shokusei: string | null;
  grade: string | null;
  /** その行のグレード・円を見られるか（列を出すかの判定に使う）。 */
  gradeVisible: boolean;
  compensation: boolean;
  filled: boolean;
  updatedAt: Date | null;
  /** ① VALUE評価に使う値（直した値があればそれ）。見られない・値なしは null。未記入の人も 360度評価の値は出す。 */
  valueScore: number | null;
  /** 管理者が直した値か。見られない・値なしは null。 */
  valueOverridden: boolean | null;
  /** その期に評価するか（goalEligibility。null = 入社日かグレードが未登録で判定できない）。理由（グレードなど）は行に持たない。 */
  evaluated: boolean | null;
  /** 直属上司の名前。不在は null。 */
  supervisorName: string | null;
  promotionTotal: number | null;
  /** 短い判定（対象 / 不可 / あと◯pt / 360待ち / 対象外）。未記入は null（評価の対象外なら未記入でも「対象外」）。 */
  judgement: string | null;
  /** ボーナスの獲得ポイント。財務ゲートを通らない・未記入は null。 */
  bonusPoints: number | null;
  /** ボーナス支給額（円）。報酬を見られない・未記入は null。 */
  bonusAmount: number | null;
};

export function buildGoalOverviewRows(
  people: readonly GoalOverviewPerson[],
  sheets: ReadonlyMap<number, GoalOverviewSheet>,
  period: Pick<GoalPeriod, "code" | "endDate">,
): GoalOverviewRow[] {
  const sorted = [...people].sort(
    (a, b) =>
      (a.shokuseiOrder ?? Number.POSITIVE_INFINITY) - (b.shokuseiOrder ?? Number.POSITIVE_INFINITY) ||
      a.name.localeCompare(b.name, "ja") ||
      a.id - b.id,
  );
  return sorted.map((p): GoalOverviewRow => {
    const sheet = sheets.get(p.id);
    const base = {
      memberId: p.id,
      name: p.name,
      shokusei: p.shokuseiName,
      grade: p.gradeVisible ? p.grade : null,
      gradeVisible: p.gradeVisible,
      compensation: p.compensation,
    };
    const { evaluated } = goalEligibility({ hireDate: p.hireDate, gradeAtPeriodEnd: p.gradeAtPeriodEnd, periodCode: period.code });
    const who = { evaluated, supervisorName: p.supervisor?.name ?? null };
    const promotion = sheet?.data.promotion ?? { valueOverride: "" };
    const score = visibleValueScore(p.valueScore, promotion);
    const value = { valueScore: score, valueOverridden: score === null ? null : valueOverrideOf(promotion) !== null };
    if (!sheet) {
      return {
        ...base,
        ...value,
        ...who,
        filled: false,
        updatedAt: null,
        promotionTotal: null,
        judgement: evaluated === false ? promotionJudgementShort({ kind: "notEvaluated", total: 0 }) : null,
        bonusPoints: null,
        bonusAmount: null,
      };
    }
    const tenure = tenurePoint(p.hireDate, period.endDate);
    const bonus = bonusScore(sheet.data.bonus, { noSupervisor: p.supervisor === null, evaluated });
    return {
      ...base,
      ...value,
      ...who,
      filled: true,
      updatedAt: sheet.updatedAt,
      promotionTotal: promotionTotal(sheet.data.promotion, tenure),
      judgement: promotionJudgementShort(promotionJudgement(sheet.data.promotion, tenure, score, evaluated)),
      bonusPoints: bonus.points,
      bonusAmount: p.compensation ? bonus.amount : null,
    };
  });
}

/** CSV の見出し（画面の列と同じ順）。 */
export const GOAL_OVERVIEW_CSV_HEADER = [
  "名前",
  "職制",
  "グレード",
  "記入",
  "更新日",
  "360度評価",
  "360度評価の出どころ",
  "昇格 合計pt",
  "判定",
  "ボーナス pt",
  "ボーナス支給額（円）",
  "直属上司",
] as const;

/** 360度評価の出どころ（一覧・CSV）。値が無ければ null。 */
export function valueSourceLabel(r: Pick<GoalOverviewRow, "valueOverridden">): string | null {
  return r.valueOverridden === null ? null : r.valueOverridden ? "管理者が直した値" : "自動";
}

/** CSV の 1 行。null は空欄。 */
export function goalOverviewCsvRow(r: GoalOverviewRow, formatUpdated: (d: Date) => string): (string | number | null)[] {
  return [
    r.name,
    r.shokusei,
    r.grade,
    r.filled ? "記入中" : "未記入",
    r.updatedAt ? formatUpdated(r.updatedAt) : null,
    r.valueScore === null ? null : formatValueScore(r.valueScore),
    valueSourceLabel(r),
    r.promotionTotal,
    r.judgement,
    r.bonusPoints,
    r.bonusAmount,
    r.supervisorName ?? "不在",
  ];
}
