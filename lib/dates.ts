/** 日付（'YYYY-MM-DD'）の小道具。業務日付は日本時間で数える。 */

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 日付の入力欄（<input type="date">）の上限。max が無いとブラウザは年を 6 桁まで受け付け、続けて打つと「202612」のような年になる。
 * 4 桁の年に収めると、年を打ち終えた時点で月へ進む。共通の Input（components/ui/Input.tsx）は type="date" に自動で付ける。
 */
export const DATE_INPUT_MAX = "9999-12-31";

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = ISO_DATE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export function toIsoDate(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function parseIsoDate(iso: string): Date {
  if (!isIsoDate(iso)) throw new Error(`invalid date: ${iso}`);
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** 日本時間の今日。 */
export function todayIso(now: Date = new Date()): string {
  return toIsoDate(new Date(now.getTime() + 9 * 60 * 60 * 1000));
}

/** その日を含む週の月曜。 */
export function mondayOf(iso: string): string {
  const d = parseIsoDate(iso);
  const dow = d.getUTCDay() || 7; // 月=1 … 日=7
  return toIsoDate(new Date(d.getTime() - (dow - 1) * DAY_MS));
}

export function addDays(iso: string, days: number): string {
  return toIsoDate(new Date(parseIsoDate(iso).getTime() + days * DAY_MS));
}
