/**
 * ◯/◯ の指標の分母を、決まりから出す（純関数）。指標キー → 決まり。
 *   有休（paid_leave_usage）: 年ごと。入社日と付与表から付与日数（lib/talent/paid-leave.ts）
 *   フレックス・テレワークチケット: 月ごと。その月の 1 日のグレードで持てる枚数（lib/talent/tickets.ts）
 * 値に分母を入れて保存した（「3/10」の形）ときはそちらを優先する（表と違う人のため）。
 * 決まりを足すときは RULES に 1 行足す。
 */
import { currentGrade, type GradeChangeIn } from "./history";
import { PAID_LEAVE_METRIC_KEY, paidLeaveGrantDays } from "./paid-leave";
import { monthlyTickets } from "./tickets";

export type TotalContext = { hireDate: string | null; gradeChanges: readonly GradeChangeIn[] };

type TotalRule = {
  /** カードに添える「分子/分母」の意味。 */
  caption: string;
  total: (periodKey: string, ctx: TotalContext) => number | null;
};

const ticketRule: TotalRule = {
  caption: "使用/所持（枚）",
  total: (periodKey, ctx) => (/^\d{4}-\d{2}$/.test(periodKey) ? monthlyTickets(currentGrade(ctx.gradeChanges, `${periodKey}-01`)) : null),
};

const RULES: ReadonlyMap<string, TotalRule> = new Map([
  [PAID_LEAVE_METRIC_KEY, { caption: "消化/付与（日）", total: (periodKey, ctx) => paidLeaveGrantDays(ctx.hireDate, periodKey) }],
  ["flex_ticket_count", ticketRule],
  ["telework_ticket_count", ticketRule],
]);

/** 指標に決まりがあれば、その意味（カードの添え書き）。 */
export function totalCaption(metricKey: string): string | null {
  return RULES.get(metricKey)?.caption ?? null;
}

/**
 * 表示用の分母：保存した分母があればそれ、無ければ決まりから出した数。
 * shownTotal は画面に出す分母、total は保存した分母のまま（直すときの初期値に使う）。
 */
export function withShownTotals<T extends { periodKey: string; total: number | null }>(
  metricKey: string,
  values: readonly T[],
  ctx: TotalContext,
): (T & { shownTotal: number | null })[] {
  const rule = RULES.get(metricKey);
  return values.map((x) => ({ ...x, shownTotal: x.total ?? (rule ? rule.total(x.periodKey, ctx) : null) }));
}
