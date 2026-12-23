/**
 * 毎朝の通知の「いつ載せるか」（純関数）。
 *
 * 期日のあるもの（プロジェクトの終了日・タスクの期日・入退社の手順・目標シートの期限）は、
 * 7 日前・3 日前・当日に 1 回ずつ載せ、過ぎたら片づくまで送る日ごとに「期限切れ N日」で載せる。
 *
 * - 送る日（isNotifyDay）でない日に 7 日前・3 日前・当日が当たるときは、その前の最後の送る日に載せる（飛ばさない）。
 *   今日の受け持ち = [今日, 次の送る日)。送る日どうしの受け持ちは重ならず隙間も無いので、どの日も 1 回だけ当たる。
 *   例：7 日前が土曜 → 金曜に載せる。期日が土曜 → 金曜に「今日まで」で載せる（月曜からは期限切れ）。
 * - 連休明けなどで受け持ちに 2 つ以上当たるときは近い方（当日 → 3 日前 → 7 日前）だけを載せる。
 * - 期限切れの N日 は暦の日数（今日 − 期日）。日付と並べて読んで合うように、営業日ではなく暦で数える。
 */
import { addDays, daysUntil } from "@/lib/onoff/dates";

/** 送る日か（土日・祝日・年末年始休暇でない日。lib/notify/digest.ts の isNotifyDay に勤務ルールを付けたもの）。 */
export type NotifyDayFn = (d: Date) => boolean;

/**
 * 段。open は期日の無い「動かしてほしいもの」（返事待ちの依頼・提案、返ってきた相談、決まった提案など）。
 * 期限切れの下・今日までの上に見出しなしで並ぶ。期日のある種類（プロジェクト・タスク・入退社・ログ・目標シート）は使わない。
 */
export type DueStage = { kind: "overdue"; days: number } | { kind: "open" } | { kind: "today" } | { kind: "before"; days: 3 | 7 };

/** 何日前に知らせるか（近い順）。0 = 当日。 */
export const REMIND_BEFORE_DAYS = [0, 3, 7] as const;

/** 送る日を探す範囲（年末年始休暇と連休が重なっても足りる長さ）。超えたら勤務ルールがおかしいので止める。 */
const SEARCH_LIMIT_DAYS = 60;

/** today より後の最初の送る日。 */
export function nextNotifyDay(today: Date, isDay: NotifyDayFn): Date {
  for (let i = 1; i <= SEARCH_LIMIT_DAYS; i++) {
    const d = addDays(today, i);
    if (isDay(d)) return d;
  }
  throw new Error(`notify: ${SEARCH_LIMIT_DAYS} 日先まで送る日がありません`);
}

/**
 * 期日 due のものを今日の通知に載せるか、載せるならどの段か。載せないなら null。
 * 期限切れ：due < today。当日・3 日前・7 日前：due − N が [today, 次の送る日) に入る（近い段を優先）。
 */
export function reminderStage(due: Date, today: Date, isDay: NotifyDayFn): DueStage | null {
  if (due < today) return { kind: "overdue", days: daysUntil(today, due) };
  const next = nextNotifyDay(today, isDay);
  for (const n of REMIND_BEFORE_DAYS) {
    const t = addDays(due, -n);
    if (t >= today && t < next) return n === 0 ? { kind: "today" } : { kind: "before", days: n };
  }
  return null;
}

/** 載せうる期日の上限（これより前の期日だけ読めばよい。DB の絞り込み用）。= 次の送る日 + 7 日（含まない）。 */
export function reminderHorizon(today: Date, isDay: NotifyDayFn): Date {
  return addDays(nextNotifyDay(today, isDay), Math.max(...REMIND_BEFORE_DAYS));
}

/** from より後で to 以下の送る日の数（from < d ≤ to）。期限切れが何営業日続いているかに使う。 */
export function notifyDaysBetween(from: Date, to: Date, isDay: NotifyDayFn): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (isDay(d)) n++;
  return n;
}

/** 月曜 weekStart の週（月〜日）の最後の送る日。週がまるごと休みなら null。 */
export function lastNotifyDayOfWeek(weekStart: Date, isDay: NotifyDayFn): Date | null {
  for (let i = 6; i >= 0; i--) {
    const d = addDays(weekStart, i);
    if (isDay(d)) return d;
  }
  return null;
}
