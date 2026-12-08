/**
 * 月で数えるための小道具（純関数）。月は 'YYYY-MM'。
 * 年度は 4 月〜3 月、上期 = 4〜9 月、下期 = 10〜3 月（職制 PL 雛形のスプレッドシートと同じ区切り）。
 * 期（periods）は半期なので、期の 6 か月がそのまま上期か下期になる。
 */
import { isIsoDate } from "../dates";

const MONTH = /^(\d{4})-(\d{2})$/;

export function isMonthKey(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = MONTH.exec(v);
  return m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

/** 'YYYY-MM-DD' → 'YYYY-MM'。 */
export function monthOf(iso: string): string {
  if (!isIsoDate(iso)) throw new Error(`monthOf: invalid date ${iso}`);
  return iso.slice(0, 7);
}

/** 月をずらす（-12 で前年の同じ月）。 */
export function shiftMonth(month: string, delta: number): string {
  if (!isMonthKey(month)) throw new Error(`shiftMonth: invalid month ${month}`);
  const [y, m] = month.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

/** 月の初日 'YYYY-MM-01'。 */
export function monthStart(month: string): string {
  if (!isMonthKey(month)) throw new Error(`monthStart: invalid month ${month}`);
  return `${month}-01`;
}

/** 月の末日。 */
export function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

/** 期の開始日〜終了日にかかる月（期は月初〜月末なので、ふつうは 6 つ）。 */
export function periodMonths(startDate: string, endDate: string): string[] {
  const first = monthOf(startDate);
  const last = monthOf(endDate);
  if (first > last) throw new Error(`periodMonths: start after end ${startDate} ${endDate}`);
  const out: string[] = [];
  for (let m = first; m <= last; m = shiftMonth(m, 1)) out.push(m);
  return out;
}

/** 日付が入る月の位置（0 始まり）。期の外は最初か最後の月に寄せる。 */
export function monthIndexClamped(months: readonly string[], iso: string): number {
  if (months.length === 0) throw new Error("monthIndexClamped: no months");
  const key = monthOf(iso);
  if (key < months[0]) return 0;
  if (key > months[months.length - 1]) return months.length - 1;
  const i = months.indexOf(key);
  if (i < 0) throw new Error(`monthIndexClamped: gap at ${key}`);
  return i;
}

/** 表示用：'2026-10' → '10月'。 */
export function monthLabel(month: string): string {
  return `${Number(month.slice(5, 7))}月`;
}

/** 年度（4 月始まり）。'2027-01' → 2026。 */
export function fiscalYearOf(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return m >= 4 ? y : y - 1;
}

/** 上期（4〜9 月）か下期（10〜3 月）か。 */
export function halfOf(month: string): "上期" | "下期" {
  const m = Number(month.slice(5, 7));
  return m >= 4 && m <= 9 ? "上期" : "下期";
}

/**
 * 整数 total を重みで割り振る（最大剰余法）。合計は必ず total に一致する。
 * 重みがすべて 0 なら全部 0（total が 0 でなければエラー：配る先が無い）。
 */
export function allocate(total: number, weights: readonly number[]): number[] {
  if (!Number.isSafeInteger(total)) throw new Error(`allocate: total must be an integer (${total})`);
  if (weights.some((w) => !(w >= 0))) throw new Error("allocate: weights must be >= 0");
  const sumW = weights.reduce((s, w) => s + w, 0);
  if (sumW === 0) {
    if (total !== 0) throw new Error("allocate: nothing to allocate to");
    return weights.map(() => 0);
  }
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = weights.map((w) => (abs * w) / sumW);
  const out = raw.map(Math.floor);
  let rest = abs - out.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    if (weights[i] === 0) continue;
    out[i] += 1;
    rest -= 1;
  }
  return out.map((v) => v * sign);
}
