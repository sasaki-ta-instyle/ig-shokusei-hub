/**
 * 残業と、プロジェクトの時間予算・KPI の集計（純関数）。
 *
 * - 月の残業：人ごとに「うち残業」の月合計（ログの週の月曜がある月で数える）を、その月の固定残業時間（勤務ルール）と比べる。
 *   承認済み・未承認の両方を数える（本人が入れた時点で、固定残業を超えそうか分かるように）
 * - プロジェクト：使った時間・うち残業は承認済みだけ（未承認は別）。消化率 = 承認済みの時間 ÷ 予算時間
 * - KPI：中止したタスクは数えない。判定済み = 期待以上・どおり・届かず。未判定 = KPI があって判定がまだのもの。
 *   達成率 =（期待以上 ＋ どおり）÷ 判定済み
 */
import type { Judgement, TaskStatus } from "@/db/schema";
import { monthOf } from "./months";
import { fixedOvertimeHoursOn, type WorkRule } from "./wage";

const halves = (values: readonly number[]) => values.reduce((s, h) => s + Math.round(h * 2), 0) / 2;

export type MonthlyOvertime = {
  /** 'YYYY-MM'。 */
  month: string;
  overtimeHours: number;
  /** その月の固定残業時間。勤務ルールが無ければ null（超えたかどうかは判定しない）。 */
  fixedHours: number | null;
  /** 固定残業まで残り（超えていれば負）。fixedHours が null なら null。 */
  remainingHours: number | null;
  exceeded: boolean;
};

/** 1 人分のログから、その月の残業の合計と固定残業との比較。 */
export function monthlyOvertime(
  logs: readonly { weekStart: string; overtimeHours: number }[],
  rules: readonly WorkRule[],
  month: string,
): MonthlyOvertime {
  const overtimeHours = halves(logs.filter((l) => monthOf(l.weekStart) === month).map((l) => l.overtimeHours));
  const fixedHours = fixedOvertimeHoursOn(rules, month);
  const remainingHours = fixedHours === null ? null : (Math.round(fixedHours * 2) - Math.round(overtimeHours * 2)) / 2;
  return { month, overtimeHours, fixedHours, remainingHours, exceeded: remainingHours !== null && remainingHours < 0 };
}

export type KpiBreakdown = {
  above: number;
  meet: number;
  below: number;
  /** KPI があって判定がまだのタスク。 */
  unjudged: number;
  judged: number;
  /**（期待以上 ＋ どおり）÷ 判定済み。判定済みが 0 なら null。0〜1。 */
  achievementRate: number | null;
};

export type SummaryTaskIn = {
  kpi: string | null;
  judgement: Judgement | null;
  status: TaskStatus;
  estimatedHours: number | null;
};

export function kpiBreakdown(tasks: readonly SummaryTaskIn[]): KpiBreakdown {
  const out = { above: 0, meet: 0, below: 0, unjudged: 0 };
  for (const t of tasks) {
    if (t.status === "canceled") continue;
    if (t.judgement !== null) out[t.judgement] += 1;
    else if (t.kpi !== null && t.kpi.trim() !== "") out.unjudged += 1;
  }
  const judged = out.above + out.meet + out.below;
  return { ...out, judged, achievementRate: judged === 0 ? null : (out.above + out.meet) / judged };
}

export type SummaryLogIn = { hours: number; overtimeHours: number; approved: boolean };

export type ProjectHoursSummary = {
  /** null = 予算時間が未設定。 */
  budgetHours: number | null;
  /** 承認済みの時間。 */
  usedHours: number;
  /** 承認済みのうち残業。 */
  overtimeHours: number;
  /** 未承認の時間（使った時間には入れない）。 */
  pendingHours: number;
  /** 残業 ÷ 使った時間（0〜1）。使った時間が 0 なら null。 */
  overtimeRatio: number | null;
  /** 使った時間 ÷ 予算時間 × 100。予算が未設定か 0 なら null。 */
  consumptionPct: number | null;
  /** 予算 − 使った時間（超えていれば負）。予算が未設定なら null。 */
  remainingHours: number | null;
  /** タスクの見込み時間の合計（中止を除く）。 */
  estimatedHours: number;
  kpi: KpiBreakdown;
};

export function projectHoursSummary(input: {
  budgetHours: number | null;
  logs: readonly SummaryLogIn[];
  tasks: readonly SummaryTaskIn[];
}): ProjectHoursSummary {
  const { budgetHours } = input;
  if (budgetHours !== null && (!Number.isFinite(budgetHours) || budgetHours < 0)) {
    throw new Error(`projectHoursSummary: invalid budgetHours ${budgetHours}`);
  }
  const approved = input.logs.filter((l) => l.approved);
  const usedHours = halves(approved.map((l) => l.hours));
  const overtimeHours = halves(approved.map((l) => l.overtimeHours));
  const pendingHours = halves(input.logs.filter((l) => !l.approved).map((l) => l.hours));
  const live = input.tasks.filter((t) => t.status !== "canceled");
  return {
    budgetHours,
    usedHours,
    overtimeHours,
    pendingHours,
    overtimeRatio: usedHours === 0 ? null : overtimeHours / usedHours,
    consumptionPct: budgetHours === null || budgetHours === 0 ? null : (usedHours / budgetHours) * 100,
    remainingHours: budgetHours === null ? null : Math.round((budgetHours - usedHours) * 10) / 10,
    estimatedHours: live.reduce((s, t) => s + Math.round((t.estimatedHours ?? 0) * 10), 0) / 10,
    kpi: kpiBreakdown(input.tasks),
  };
}

/**
 * 1 行の「うち残業」の検証。0 以上・0.5 刻み・その行の時間以下。問題があればメッセージ、なければ null。
 * DB の check 制約（overtime_hours <= hours・0.5 刻み）と同じ決まりを、保存前に分かる言葉で返す。
 */
export function overtimeError(hours: number, overtimeHours: number): string | null {
  if (!Number.isFinite(overtimeHours) || overtimeHours < 0) return "うち残業は 0 以上で入力してください";
  if ((overtimeHours * 2) % 1 !== 0) return "うち残業は 0.5 刻みで入力してください";
  if (overtimeHours > hours) return "うち残業はその行の時間以下にしてください";
  return null;
}
