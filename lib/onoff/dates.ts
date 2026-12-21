/**
 * 入退社の日付（純関数）。hr_ の日付列は Prisma の @db.Date と同じく「UTC 0 時の Date」で扱う（db/schema.ts の hrDate）。
 * 「今日」は日本時間。
 */

const DAY = 86_400_000;
const WD = ["日", "月", "火", "水", "木", "金", "土"];

/** 入力の "YYYY-MM-DD" → UTC 0 時の Date。形が違う・存在しない日なら null。 */
export function parseDate(v: FormDataEntryValue | null | undefined): Date | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

/** CSV の日付（2026/1/5・2026-01-05・2026/01/05 10:00 など、年月日で始まるもの）→ UTC 0 時の Date。読めなければ null。 */
export function parseLooseDate(v: string): Date | null {
  const m = v.trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  return m ? parseDate(`${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`) : null;
}

/** 今日（日本時間）の UTC 0 時。 */
export function todayJst(now: number = Date.now()): Date {
  const d = new Date(now + 9 * 3600_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY);
}

/** d まで何日か（過ぎていればマイナス）。 */
export function daysUntil(d: Date, today: Date): number {
  return Math.round((d.getTime() - today.getTime()) / DAY);
}

/** 1/5（月）。withYear で 2026/1/5（月）。null は —。 */
export function fmtDate(d: Date | null | undefined, withYear = false): string {
  if (!d) return "—";
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WD[d.getUTCDay()]}）`;
  return withYear ? `${d.getUTCFullYear()}/${md}` : md;
}

/** "YYYY-MM-DD"（null は空文字）。 */
export function isoDate(d: Date | null | undefined): string {
  return d ? d.toISOString().slice(0, 10) : "";
}

/** 日時（日本時間）"YYYY/MM/DD HH:MM"。変更履歴の表示用。 */
export function fmtDateTimeJst(d: Date): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ").replace(/-/g, "/");
}

/** 日付どうしが同じ日か（どちらも null も同じ）。 */
export function sameDate(a: Date | null | undefined, b: Date | null | undefined): boolean {
  return isoDate(a) === isoDate(b);
}

/** 案件の基準日の表示（入社 2026/1/5（月） / 最終出勤 … / 退職 …）。 */
export function caseBaseLabel(c: { kind: "JOIN" | "LEAVE"; joinDate: Date | null; lastWorkDate: Date | null; leaveDate: Date | null }): string {
  if (c.kind === "JOIN") return `入社 ${fmtDate(c.joinDate, true)}`;
  const parts: string[] = [];
  if (c.lastWorkDate) parts.push(`最終出勤 ${fmtDate(c.lastWorkDate, true)}`);
  if (c.leaveDate) parts.push(`退職 ${fmtDate(c.leaveDate, true)}`);
  return parts.join(" / ");
}
