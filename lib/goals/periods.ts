/**
 * 目標シートの期（純関数）。どの期を選べるか・書けるか・URL の ?period= をどう読むかを 1 か所で決める。
 * DB から読むのは lib/goals/data.ts（loadGoalPeriods）。
 * - 選べる期：始まった期（start_date ≦ 今日）と、シートが 1 枚でもある期と、今の期。新しい順
 * - 書ける期：締めていない（goal_period_closures に行が無い）かつ始まった期。締めた期は誰も書けない
 * - ?period= は選べる期のコードだけを受ける。知らない値・形の違う値・複数指定は invalid（今の期に黙って戻さない）
 */

/** startDate / endDate = 期の始まり・終わりの日（'YYYY-MM-DD'。② 在籍期間は終わりの日で数え、つなぐ先のプロジェクトは始まりの日より後に終わるものだけ）。 */
export type GoalPeriod = {
  id: number;
  code: string;
  label: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  /** 締めた期（goal_period_closures に行がある）。 */
  closed: boolean;
};

/** その期のシートを書けるか：締めていない、かつ始まっている（今日が始まりの日以降）。 */
export function goalPeriodEditable(period: Pick<GoalPeriod, "closed" | "startDate">, today: string): boolean {
  return !period.closed && period.startDate <= today;
}

/** 選べる期（新しい順）。withSheets = シートが 1 枚でもある期のコード。 */
export function selectableGoalPeriods(periods: readonly GoalPeriod[], withSheets: ReadonlySet<string>, today: string): GoalPeriod[] {
  return periods
    .filter((p) => p.startDate <= today || p.isCurrent || withSheets.has(p.code))
    .sort((a, b) => (a.startDate === b.startDate ? b.id - a.id : a.startDate < b.startDate ? 1 : -1));
}

export type GoalPeriodChoice =
  /** 指定された期、または指定が無いときの今の期。 */
  | { kind: "ok"; period: GoalPeriod }
  /** 指定が無く、今の期も無い。 */
  | { kind: "none" }
  /** 指定が正しくない（知らないコード・形が違う・複数）。 */
  | { kind: "invalid" };

const CODE_RE = /^[A-Za-z0-9_-]{1,20}$/;

/** ?period= を選べる期から選ぶ。指定が無ければ今の期。 */
export function chooseGoalPeriod(raw: string | readonly string[] | null | undefined, selectable: readonly GoalPeriod[]): GoalPeriodChoice {
  if (raw === undefined || raw === null) {
    const current = selectable.find((p) => p.isCurrent);
    return current ? { kind: "ok", period: current } : { kind: "none" };
  }
  if (typeof raw !== "string" || !CODE_RE.test(raw)) return { kind: "invalid" };
  const period = selectable.find((p) => p.code === raw);
  return period ? { kind: "ok", period } : { kind: "invalid" };
}

/** URL の後ろに付ける ?period=。 */
export function goalPeriodQuery(period: Pick<GoalPeriod, "code">): string {
  return `?period=${encodeURIComponent(period.code)}`;
}
