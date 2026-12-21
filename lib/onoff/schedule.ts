/**
 * 手順の期日（ig-onoff の src/lib/schedule.ts）。純関数。日付は UTC 0 時の Date（lib/onoff/dates.ts）。
 * 営業日は土日と日本の祝日を除く（./holidays.ts）。会社独自の休み（年末年始など）は見ないので、必要なら手で期日を直す。
 */
import type { HrAnchor } from "@/db/schema";
import { addDays, sameDate } from "./dates";
import { isJpHoliday } from "./holidays";

export type CaseDates = { joinDate: Date | null; lastWorkDate: Date | null; leaveDate: Date | null };
export type DueRule = { anchor: HrAnchor; offsetDays: number; businessDays: boolean };

export function anchorDate(anchor: HrAnchor, c: CaseDates): Date | null {
  switch (anchor) {
    case "JOIN_DATE":
      return c.joinDate;
    case "LAST_DAY":
      return c.lastWorkDate ?? c.leaveDate;
    case "LEAVE_DATE":
      return c.leaveDate ?? c.lastWorkDate;
    case "NONE":
      return null;
  }
}

export function isOffDay(d: Date): boolean {
  const w = d.getUTCDay();
  return w === 0 || w === 6 || isJpHoliday(d);
}

/** n 営業日後（マイナスなら前）。0 はその日のまま。 */
export function addBusinessDays(d: Date, n: number): Date {
  let cur = d;
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0; ) {
    cur = addDays(cur, step);
    if (!isOffDay(cur)) left--;
  }
  return cur;
}

export function computeDue(t: DueRule, c: CaseDates): Date | null {
  const base = anchorDate(t.anchor, c);
  if (!base) return null;
  return t.businessDays ? addBusinessDays(base, t.offsetDays) : addDays(base, t.offsetDays);
}

/** 基準日を変えたあと、手で期日を変えていない手順の新しい期日（変わるものだけ）。 */
export function recalcDues<T extends DueRule & { id: number; dueDate: Date | null; dueOverridden: boolean }>(
  tasks: T[],
  c: CaseDates,
): { id: number; dueDate: Date | null }[] {
  return tasks
    .filter((t) => !t.dueOverridden)
    .map((t) => ({ id: t.id, dueDate: computeDue(t, c), before: t.dueDate }))
    .filter((x) => !sameDate(x.dueDate, x.before))
    .map(({ id, dueDate }) => ({ id, dueDate }));
}

/** 手順の期日を手で入れたとき（空欄 = 期日なし）。計算どおりの日付に戻したら「手で変更」を外す。 */
export function dueFromInput(input: Date | null, computed: Date | null): { dueDate: Date | null; dueOverridden: boolean } {
  return { dueDate: input, dueOverridden: input === null ? computed !== null : !sameDate(input, computed) };
}

/** 今週の日曜（月曜始まりの週末）。 */
export function endOfWeek(today: Date): Date {
  const w = today.getUTCDay();
  return addDays(today, w === 0 ? 0 : 7 - w);
}

const ANCHOR_BASE: Record<Exclude<HrAnchor, "NONE">, string> = { JOIN_DATE: "入社日", LAST_DAY: "最終出勤日", LEAVE_DATE: "退職日" };

/** タイミングの既定の表示（ひな形でタイミングを空欄にしたとき）。 */
export function defaultTiming(anchor: HrAnchor, offset: number): string {
  if (anchor === "NONE") return "確定後すぐ";
  const base = ANCHOR_BASE[anchor];
  if (offset === 0) return base;
  const abs = Math.abs(offset);
  const span = abs % 7 === 0 ? `${abs / 7}週間` : `${abs}日`;
  return `${base}の${span}${offset < 0 ? "前" : "後"}`;
}

/** ひな形の一覧で見せる期日の決まり（入社日 -3営業日 など）。 */
export function offsetLabel(t: DueRule): string {
  if (t.anchor === "NONE") return "期日なし";
  const n = t.offsetDays;
  return `${ANCHOR_BASE[t.anchor]} ${n === 0 ? "当日" : `${n > 0 ? "+" : ""}${n}${t.businessDays ? "営業日" : "日"}`}`;
}
