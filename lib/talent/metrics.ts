/**
 * タレント指標（純関数）：単位・区切り・見られる範囲の表示名、期間キー、値の検証と表示。
 * 期間キー：month = 'YYYY-MM'、half = 'YYYYH1'（その年の 4〜9 月）/ 'YYYYH2'（その年の 10 月〜翌 3 月）、year = 'YYYY'（暦年）。
 * 半期は 4 月始まりで、lib/pl/months.ts の fiscalYearOf / halfOf と同じ区切り（期のコード '2026H2' とも揃う）。
 * year は人ごとに基準日が違うもの（有休の付与など）に使い、その年に付与・発生した分を 1 行にする。
 * ratio は「分子/分母」（有休の消化/付与、チケットの使用/所持）。value に分子、total に分母。分母を入れなければ決まりから出す（lib/talent/metric-totals.ts）。
 */
import type { TalentGranularity, TalentUnit, TalentVisibility } from "@/db/schema";
import { fiscalYearOf, halfOf, isMonthKey } from "@/lib/pl/months";
import type { TalentAccess } from "./access-rules";

export const UNIT_LABEL: Record<TalentUnit, string> = { percent: "％", count: "回数", score: "点（0〜5）", days: "日数", hours: "時間", ratio: "◯/◯" };
export const GRANULARITY_LABEL: Record<TalentGranularity, string> = { month: "月ごと", half: "半期ごと", year: "年ごと" };

/** 区切りごとの期間の書き方（入力欄の例と、誤りのときの案内）。 */
export const PERIOD_EXAMPLE: Record<TalentGranularity, string> = { month: "2026-11", half: "2026H2", year: "2026" };
export const VISIBILITY_LABEL: Record<TalentVisibility, string> = {
  all: "全員",
  line: "本人と上長ライン",
  lead_only: "上長ラインだけ（本人には見せない）",
};

const HALF_KEY = /^(\d{4})H([12])$/;
const YEAR_KEY = /^\d{4}$/;

/** 区切りに合った期間キーか。 */
export function isPeriodKey(granularity: TalentGranularity, key: unknown): key is string {
  if (typeof key !== "string") return false;
  switch (granularity) {
    case "month":
      return isMonthKey(key);
    case "half":
      return HALF_KEY.test(key);
    case "year":
      return YEAR_KEY.test(key);
  }
}

/** 期間の誤りの案内。 */
export function periodFormatError(granularity: TalentGranularity): string {
  return `期間は ${PERIOD_EXAMPLE[granularity]} の形（${GRANULARITY_LABEL[granularity]}）で入れてください`;
}

/** 日付（'YYYY-MM-DD'）が入る期間キー。 */
export function periodKeyOf(granularity: TalentGranularity, isoDate: string): string {
  const month = isoDate.slice(0, 7);
  switch (granularity) {
    case "month":
      return month;
    case "half":
      return `${fiscalYearOf(month)}H${halfOf(month) === "上期" ? 1 : 2}`;
    case "year":
      return isoDate.slice(0, 4);
  }
}

/** 表示名。'2026-11' → '2026年11月'、'2026H2' → '2026 下期'、'2026' → '2026年'。 */
export function periodLabel(key: string): string {
  const h = HALF_KEY.exec(key);
  if (h) return `${h[1]} ${h[2] === "1" ? "上期" : "下期"}`;
  if (isMonthKey(key)) return `${key.slice(0, 4)}年${Number(key.slice(5, 7))}月`;
  if (YEAR_KEY.test(key)) return `${key}年`;
  return key;
}

/** total は ratio の分母（それ以外は常に null）。 */
export type ParsedValue = { ok: true; value: string; total: string | null } | { ok: false; error: string };

const RATIO_PART = /^\d{1,3}(\.\d{1,2})?$/;
const RATIO_ERROR = "「3/10」の形か分子だけ（例 3。分母は決まりから出します）で、0 以上の数（小数 2 桁まで）を入力してください";

/**
 * 値の検証。numeric 列にそのまま入れる文字列で返す。
 * percent 0〜100（小数 2 桁まで）/ count・days 0 以上の整数 / score 0〜5（小数 2 桁まで）/
 * ratio「分子/分母」（どちらも 0 以上・小数 2 桁まで。分母は省いてよい＝まだ決まっていない）。
 */
export function parseMetricValue(unit: TalentUnit, raw: string): ParsedValue {
  const s = raw.trim();
  if (unit === "ratio") {
    const [num, den, ...rest] = s.split("/").map((x) => x.trim());
    if (rest.length > 0 || !RATIO_PART.test(num ?? "")) return { ok: false, error: RATIO_ERROR };
    if (den === undefined || den === "") return { ok: true, value: String(Number(num)), total: null };
    if (!RATIO_PART.test(den)) return { ok: false, error: RATIO_ERROR };
    return { ok: true, value: String(Number(num)), total: String(Number(den)) };
  }
  const single = parseSingle(unit, s);
  return single.ok ? { ...single, total: null } : single;
}

function parseSingle(unit: Exclude<TalentUnit, "ratio">, s: string): { ok: true; value: string } | { ok: false; error: string } {
  switch (unit) {
    case "percent": {
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return { ok: false, error: "0〜100 の数（小数 2 桁まで）で入力してください" };
      const n = Number(s);
      return n <= 100 ? { ok: true, value: String(n) } : { ok: false, error: "0〜100 の数（小数 2 桁まで）で入力してください" };
    }
    case "count":
    case "days": {
      if (!/^\d{1,6}$/.test(s)) return { ok: false, error: "0 以上の整数で入力してください" };
      return { ok: true, value: String(Number(s)) };
    }
    case "hours": {
      if (!/^\d{1,5}(\.\d{1,2})?$/.test(s)) return { ok: false, error: "0 以上の数（小数 2 桁まで）で入力してください" };
      return { ok: true, value: String(Number(s)) };
    }
    case "score": {
      if (!/^\d(\.\d{1,2})?$/.test(s)) return { ok: false, error: "0〜5 の数（小数 2 桁まで）で入力してください" };
      const n = Number(s);
      return n <= 5 ? { ok: true, value: String(n) } : { ok: false, error: "0〜5 の数（小数 2 桁まで）で入力してください" };
    }
  }
}

/** 値の表示。ratio は「10.5/12」（分母が無ければ「10.5/—」。単位は指標ごとに違うのでカードの添え書きで出す）。 */
export function formatMetricValue(unit: TalentUnit, value: number, total: number | null = null): string {
  const n = value.toLocaleString("ja-JP", { maximumFractionDigits: 2 });
  switch (unit) {
    case "ratio":
      return `${n}/${total === null ? "—" : total.toLocaleString("ja-JP", { maximumFractionDigits: 2 })}`;
    case "percent":
      return `${n}%`;
    case "count":
      return `${n} 回`;
    case "days":
      return `${n} 日`;
    case "hours":
      return `${n} 時間`;
    case "score":
      return value.toLocaleString("ja-JP", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  }
}

/** 見られる範囲 → 必要な閲覧権限（all = 基本情報、line = 詳細、lead_only = 上長メモ）。 */
export function canSeeMetric(access: TalentAccess, visibility: TalentVisibility): boolean {
  switch (visibility) {
    case "all":
      return access.basic;
    case "line":
      return access.detail;
    case "lead_only":
      return access.notes;
  }
}

/** その人が見てよい visibility の一覧（DB を引く前に絞るため）。 */
export function visibleLevels(access: TalentAccess): TalentVisibility[] {
  return (["all", "line", "lead_only"] as const).filter((v) => canSeeMetric(access, v));
}

// ─── 今期・前期（人のページの表示） ────────────────────────────────────
// 「期」は半期（上期 4〜9 月 / 下期 10〜3 月）。月ごとの指標は、その半期に入った月の値をまとめる：
// 回数・日数・時間・◯/◯ は合計、％・点は平均。過去の値は DB に全部残し、画面では畳んで出す。
// 年ごとの指標（有休など）は人ごとに基準日が違うので、今年ではなく入っている最新の年を出す（latestYearKey）。

/** 足し上げてよい単位（合計で比べる）。それ以外（％・点）は平均。 */
const ADDITIVE: Record<TalentUnit, boolean> = { percent: false, count: true, score: false, days: true, hours: true, ratio: true };

/** 一つ前の半期。'2026H2' → '2026H1'、'2026H1' → '2025H2'。 */
export function previousHalfKey(halfKey: string): string {
  const h = HALF_KEY.exec(halfKey);
  if (!h) throw new Error(`半期のキーではありません: ${halfKey}`);
  return h[2] === "2" ? `${h[1]}H1` : `${Number(h[1]) - 1}H2`;
}

/** 一つ前の期間（半期か年）。 */
export function previousPeriodKey(key: string): string {
  if (YEAR_KEY.test(key)) return String(Number(key) - 1);
  return previousHalfKey(key);
}

/** 年ごとの指標で、値の入っている最新の年。無ければ fallback（今年）。 */
export function latestYearKey(values: readonly { periodKey: string }[], fallback: string): string {
  const years = values.map((x) => x.periodKey).filter((k) => YEAR_KEY.test(k));
  return years.length === 0 ? fallback : years.reduce((a, b) => (b > a ? b : a));
}

export type HalfSummary = {
  /** 期間の値（月ごとの指標は合計か平均）。 */
  value: number;
  /** ratio の分母（合計。1 つでも分母が無ければ null）。ratio 以外は null。 */
  total: number | null;
  /** まとめた月の数（半期ごとの指標は 1）。 */
  months: number;
  /** 月ごとの指標で、合計したもの（比べるときは月平均を使う）。 */
  summed: boolean;
  note: string | null;
};

/**
 * 期間 periodKey の値。値が無ければ null。
 * 半期・年ごとの指標はその期間の値をそのまま、月ごとの指標は半期 periodKey に入った月をまとめる。
 */
export function summarizeHalf(
  metric: { unit: TalentUnit; granularity: TalentGranularity },
  values: readonly { periodKey: string; value: number; total?: number | null; note?: string | null }[],
  periodKey: string,
): HalfSummary | null {
  if (metric.granularity !== "month") {
    const v = values.find((x) => x.periodKey === periodKey);
    return v ? { value: v.value, total: v.total ?? null, months: 1, summed: false, note: v.note ?? null } : null;
  }
  const inHalf = values.filter((x) => isMonthKey(x.periodKey) && periodKeyOf("half", `${x.periodKey}-01`) === periodKey);
  if (inHalf.length === 0) return null;
  const sum = inHalf.reduce((a, x) => a + x.value, 0);
  const summed = ADDITIVE[metric.unit];
  const total = metric.unit === "ratio" && inHalf.every((x) => x.total != null) ? inHalf.reduce((a, x) => a + (x.total ?? 0), 0) : null;
  return { value: summed ? sum : sum / inHalf.length, total, months: inHalf.length, summed, note: null };
}

/** 比べるための値：合計したものは月平均、それ以外はそのまま。 */
export function comparableValue(s: HalfSummary): number {
  return s.summed ? s.value / s.months : s.value;
}
