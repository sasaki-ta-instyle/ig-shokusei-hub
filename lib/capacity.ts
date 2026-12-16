/**
 * 稼働可能時間（働ける時間）の目安。純関数・DB 非依存。
 * 週の働ける時間 = その週の平日のうち休みでない日 × その日の 1 日の所定時間（勤務ルール：終業 − 始業 − 休憩。lib/pl/wage.ts）。
 * 休み = 祝日と、勤務ルールの年末年始休暇。夏期休暇は日付が決まっていないので数えない。
 * 所定時間を超えた分が残業の目安になる（法定の週 40 時間ではなく、会社の所定労働時間で見る）。
 * 残業・勤怠そのものは扱わない（spec §0）。ログの週合計と並べて「入力漏れ／書きすぎ」の目安にする。
 */
import { JP_HOLIDAYS } from "./holidays-data";
import { addDays, mondayOf } from "./dates";
import { dailyScheduledHours, isYearEndHoliday, ruleOn, type WorkRule } from "./pl/wage";

/** 勤務ルールが 1 つも効いていない日に使う 1 日の時間（ルールを登録するまでの仮）。 */
export const FALLBACK_HOURS_PER_DAY = 8;

export type WeekCapacity = {
  /** 平日のうち休みでない日数。 */
  workdays: number;
  /** 平日の休み（祝日・年末年始休暇）。 */
  holidays: { date: string; name: string }[];
  /** 働ける時間（所定労働時間の合計）。 */
  hours: number;
  /** 勤務ルールが無い日があり、仮の 8 時間で数えたか。 */
  ruleMissing: boolean;
};

/** weekStart は月曜（'YYYY-MM-DD'）。月曜でなければ例外（fail-closed）。rules は勤務ルール（適用開始日ごと）。 */
export function weekCapacity(weekStart: string, rules: readonly WorkRule[]): WeekCapacity {
  if (mondayOf(weekStart) !== weekStart) throw new Error(`weekCapacity: not a monday ${weekStart}`);
  const holidays: { date: string; name: string }[] = [];
  let workdays = 0;
  let hours = 0;
  let ruleMissing = false;
  for (let i = 0; i < 5; i++) {
    const d = addDays(weekStart, i);
    const rule = ruleOn(rules, d);
    if (Object.hasOwn(JP_HOLIDAYS, d)) {
      holidays.push({ date: d, name: JP_HOLIDAYS[d] });
      continue;
    }
    if (rule && isYearEndHoliday(d, rule)) {
      holidays.push({ date: d, name: "年末年始休暇" });
      continue;
    }
    workdays++;
    if (rule) hours += dailyScheduledHours(rule);
    else {
      hours += FALLBACK_HOURS_PER_DAY;
      ruleMissing = true;
    }
  }
  return { workdays, holidays, hours, ruleMissing };
}
