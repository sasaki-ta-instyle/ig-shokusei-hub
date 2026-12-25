/**
 * 表示用フォーマッタ（金額・時間・日付）。計算はしない（計算は lib/pl）。
 * 表示の揺れを無くすため、画面で数値を文字にするときは必ずここを通す。
 */

/** 1,234,567 円 → "1,234,567"（単位なし）。 */
export function formatNumber(n: number, fractionDigits = 0): string {
  return n.toLocaleString("ja-JP", { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits });
}

/** 円。formatYen(12000000) → "12,000,000 円"。 */
export function formatYen(yen: number): string {
  return `${formatNumber(Math.round(yen))} 円`;
}

/**
 * 万円。formatMan(12000000) → "1,200 万"。
 * 1 万未満の端数は fractionDigits 桁で四捨五入（既定 0 桁）。
 */
export function formatMan(yen: number, fractionDigits = 0): string {
  return `${formatNumber(yen / 10000, fractionDigits)} 万`;
}

/**
 * 万円（1 万の倍数なら整数、端数があれば小数 1 桁）。マイナスは全角の「−」。
 * formatManAuto(12000000) → "1,200 万"、formatManAuto(12500) → "1.3 万"、formatManAuto(-4039000) → "−403.9 万"。
 */
export function formatManAuto(yen: number): string {
  const s = formatMan(Math.abs(yen), Math.abs(yen) % 10000 === 0 ? 0 : 1);
  return yen < 0 ? `−${s}` : s;
}

/** 金額の表示単位を切り替えたいとき用。 */
export type MoneyUnit = "yen" | "man";
export function formatMoney(yen: number, unit: MoneyUnit = "man"): string {
  return unit === "yen" ? formatYen(yen) : formatMan(yen);
}

/** 差（＋／−付き）。formatDiffMan(600000) → "＋60 万"。 */
export function formatDiffMan(yen: number): string {
  if (yen === 0) return "0";
  const sign = yen > 0 ? "＋" : "−";
  return `${sign}${formatMan(Math.abs(yen))}`;
}

/** 時間。formatHours(6) → "6h"、formatHours(6.5) → "6.5h"。 */
export function formatHours(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  return `${Number.isInteger(rounded) ? formatNumber(rounded) : formatNumber(rounded, 1)}h`;
}

/** 'YYYY-MM-DD' → "11/21"。年をまたぐ表示が要るときは withYear。 */
export function formatDate(iso: string | null | undefined, options: { withYear?: boolean } = {}): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return "—";
  const md = `${Number(m[2])}/${Number(m[3])}`;
  return options.withYear ? `${m[1]}/${md}` : md;
}

/** 日程の矢印。開始 → 終わり（締め切り・終了日）の並びはどの画面もこれでつなぐ。 */
export const DATE_ARROW = "→";

/**
 * 日程（開始 → 終わり）。formatDateRange('2026-12-22', '2026-12-24') → "12/22 → 12/24"。
 * 片方だけなら "12/22 →" / "→ 12/24"、どちらも無ければ "—"。
 */
export function formatDateRange(start: string | null | undefined, end: string | null | undefined, options: { withYear?: boolean } = {}): string {
  if (!start && !end) return "—";
  if (!end) return `${formatDate(start, options)} ${DATE_ARROW}`;
  if (!start) return `${DATE_ARROW} ${formatDate(end, options)}`;
  return `${formatDate(start, options)} ${DATE_ARROW} ${formatDate(end, options)}`;
}

/** 'YYYY-MM-DD' → "2026/10"（年と月だけ）。 */
export function formatYearMonth(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  return m ? `${m[1]}/${Number(m[2])}` : "—";
}

/** Date（timestamptz）→ "2026/11/21 14:05"（日本時間）。 */
export function formatDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 比率（%）。formatPct(1.5) → "1.5%"。 */
export function formatPct(pct: number): string {
  return `${pct.toLocaleString("ja-JP", { maximumFractionDigits: 2 })}%`;
}
