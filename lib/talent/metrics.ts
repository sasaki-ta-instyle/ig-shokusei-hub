/**
 * タレント指標（純関数）：単位・区切り・見られる範囲の表示名、期間キー、値の検証と表示。
 * 期間キー：month = 'YYYY-MM'、half = 'YYYYH1'（その年の 4〜9 月）/ 'YYYYH2'（その年の 10 月〜翌 3 月）。
 * 年度は 4 月始まりで、lib/pl/months.ts の fiscalYearOf / halfOf と同じ区切り（期のコード '2026H2' とも揃う）。
 */
import type { TalentGranularity, TalentUnit, TalentVisibility } from "@/db/schema";
import { fiscalYearOf, halfOf, isMonthKey } from "@/lib/pl/months";
import type { TalentAccess } from "./access-rules";

export const UNIT_LABEL: Record<TalentUnit, string> = { percent: "％", count: "回数", score: "点（0〜5）", days: "日数" };
export const GRANULARITY_LABEL: Record<TalentGranularity, string> = { month: "月ごと", half: "半期ごと" };
export const VISIBILITY_LABEL: Record<TalentVisibility, string> = {
  all: "全員",
  line: "本人と上長ライン",
  lead_only: "上長ラインだけ（本人には見せない）",
};

const HALF_KEY = /^(\d{4})H([12])$/;

/** 区切りに合った期間キーか。 */
export function isPeriodKey(granularity: TalentGranularity, key: unknown): key is string {
  if (typeof key !== "string") return false;
  return granularity === "month" ? isMonthKey(key) : HALF_KEY.test(key);
}

/** 日付（'YYYY-MM-DD'）が入る期間キー。 */
export function periodKeyOf(granularity: TalentGranularity, isoDate: string): string {
  const month = isoDate.slice(0, 7);
  if (granularity === "month") return month;
  return `${fiscalYearOf(month)}H${halfOf(month) === "上期" ? 1 : 2}`;
}

/** 表示名。'2026-11' → '2026年11月'、'2026H2' → '2026 下期'。 */
export function periodLabel(key: string): string {
  const h = HALF_KEY.exec(key);
  if (h) return `${h[1]} ${h[2] === "1" ? "上期" : "下期"}`;
  if (isMonthKey(key)) return `${key.slice(0, 4)}年${Number(key.slice(5, 7))}月`;
  return key;
}

export type ParsedValue = { ok: true; value: string } | { ok: false; error: string };

/**
 * 値の検証。numeric 列にそのまま入れる文字列で返す。
 * percent 0〜100（小数 2 桁まで）/ count・days 0 以上の整数 / score 0〜5（小数 2 桁まで）。
 */
export function parseMetricValue(unit: TalentUnit, raw: string): ParsedValue {
  const s = raw.trim();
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
    case "score": {
      if (!/^\d(\.\d{1,2})?$/.test(s)) return { ok: false, error: "0〜5 の数（小数 2 桁まで）で入力してください" };
      const n = Number(s);
      return n <= 5 ? { ok: true, value: String(n) } : { ok: false, error: "0〜5 の数（小数 2 桁まで）で入力してください" };
    }
  }
}

/** 値の表示。 */
export function formatMetricValue(unit: TalentUnit, value: number): string {
  const n = value.toLocaleString("ja-JP", { maximumFractionDigits: 2 });
  switch (unit) {
    case "percent":
      return `${n}%`;
    case "count":
      return `${n} 回`;
    case "days":
      return `${n} 日`;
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
