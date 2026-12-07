/**
 * 稼働可能時間（働ける時間）の目安。純関数・DB 非依存。
 * 週の働ける時間 = その週の平日（祝日を除く）の日数 × 1 日の所定時間（既定 8h）。
 * 残業・勤怠は扱わない（spec §0）。ログの週合計と並べて「入力漏れ／書きすぎ」の目安にする。
 */
import { JP_HOLIDAYS } from "./holidays-data";
import { addDays, mondayOf } from "./dates";

export const HOURS_PER_DAY = 8;

export type WeekCapacity = {
  /** 平日のうち祝日でない日数。 */
  workdays: number;
  /** 平日の祝日。 */
  holidays: { date: string; name: string }[];
  /** 働ける時間。 */
  hours: number;
};

/** weekStart は月曜（'YYYY-MM-DD'）。月曜でなければ例外（fail-closed）。 */
export function weekCapacity(weekStart: string, hoursPerDay = HOURS_PER_DAY): WeekCapacity {
  if (mondayOf(weekStart) !== weekStart) throw new Error(`weekCapacity: not a monday ${weekStart}`);
  const holidays: { date: string; name: string }[] = [];
  let workdays = 0;
  for (let i = 0; i < 5; i++) {
    const d = addDays(weekStart, i);
    if (Object.hasOwn(JP_HOLIDAYS, d)) holidays.push({ date: d, name: JP_HOLIDAYS[d] });
    else workdays++;
  }
  return { workdays, holidays, hours: workdays * hoursPerDay };
}
