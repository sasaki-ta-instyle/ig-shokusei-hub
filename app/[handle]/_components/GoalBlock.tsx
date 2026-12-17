/**
 * 人のページの「目標シート」（今の期）。状態（未記入 / 記入中）・昇格・昇給の合計ポイント・ボーナスの獲得ポイントと、シートへのリンク。
 * PersonPage が lib/goals/access の goalAccess（goal.view と GOAL_AUDIENCE）を確かめてから、読んだシートだけを渡す。
 * 円（ボーナスの支給額）はここには出さない（シートのページで報酬が見られる人にだけ出す）。
 * 昇格の判定の ① VALUE評価は、シートと同じく 360度評価の値（直した値があればそれ）で出す。
 * PersonPage が canViewR360 を確かめたときだけ visible: true で渡し、見られない人にはゲートを値なしとして判定する。
 * 評価の対象（入社日）と直属上司（上長の登録）もシートと同じ値で出す（lib/goals/eligibility.ts）。対象外の期は「対象外」・ボーナスは —。
 */
import Link from "next/link";
import { ArrowRight } from "@phosphor-icons/react/dist/ssr";
import { Badge } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import type { GoalPeriod, StoredGoalSheet } from "@/lib/goals/data";
import { goalEligibility, type DirectSupervisor } from "@/lib/goals/eligibility";
import { bonusScore, promotionJudgement, promotionJudgementText, tenurePoint, visibleValueScore, type ValueScoreView } from "@/lib/goals/score";

export function GoalBlock({
  memberId,
  period,
  sheet,
  hireDate,
  gradeAtPeriodEnd,
  supervisor,
  valueScore,
}: {
  memberId: number;
  period: GoalPeriod | null;
  sheet: StoredGoalSheet | null;
  hireDate: string | null;
  /** 期の終わりの日のグレード（評価の対象の判定にだけ使い、画面には出さない）。 */
  gradeAtPeriodEnd: string | null;
  supervisor: DirectSupervisor;
  valueScore: ValueScoreView;
}) {
  if (!period) return <p className="text-sm text-muted">今の期が決まっていません</p>;
  // 理由（グレード I など）は出さず、対象外とだけ出す
  const { evaluated } = goalEligibility({ hireDate, gradeAtPeriodEnd, periodCode: period.code });
  const judgement = sheet
    ? promotionJudgement(sheet.data.promotion, tenurePoint(hireDate, period.endDate), visibleValueScore(valueScore, sheet.data.promotion), evaluated)
    : null;
  const bonus = sheet ? bonusScore(sheet.data.bonus, { noSupervisor: supervisor === null, evaluated }) : null;
  return (
    <div aria-label="目標シート">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted">{period.label}</span>
        {sheet ? <Badge tone="info">記入中</Badge> : <Badge>未記入</Badge>}
        {evaluated === false ? <Badge tone="warning">この期は評価の対象外</Badge> : null}
        {sheet ? <span className="text-xs text-muted">{formatDateTime(sheet.updatedAt)} 更新</span> : null}
        <span className="flex-1" />
        <Link href={`/goals/${memberId}`} className="btn btn-secondary btn-sm">
          シートを開く
          <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
      {judgement && bonus ? (
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-[var(--r)] bg-surface px-4 py-3">
            <div className="text-xs text-muted">昇格・昇給 合計ポイント</div>
            <div className="tabular-nums mt-1 font-display text-xl font-semibold">{judgement.total} pt</div>
            <div className="mt-1 text-xs text-muted">{promotionJudgementText(judgement)}</div>
          </div>
          <div className="rounded-[var(--r)] bg-surface px-4 py-3">
            <div className="text-xs text-muted">ボーナス 獲得ポイント</div>
            <div className="tabular-nums mt-1 font-display text-xl font-semibold">{bonus.points !== null ? `${bonus.points} pt` : "—"}</div>
            <div className="mt-1 text-xs text-muted">
              {!bonus.evaluated
                ? "この期は評価の対象外"
                : bonus.phase1Pass
                  ? `Phase1 ${bonus.phase1}pt / Phase2 ${bonus.phase2}pt`
                  : `財務ゲート未通過（Phase1 ${bonus.phase1}pt < 3）`}
            </div>
            <div className="mt-1 text-xs text-muted">{supervisor ? `直属上司：${supervisor.name}` : "直属上司：不在（⑥ は空欄、⑪ は 2 倍）"}</div>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted">まだ記入はありません</p>
      )}
    </div>
  );
}
