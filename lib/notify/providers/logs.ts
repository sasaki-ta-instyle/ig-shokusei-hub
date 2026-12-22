/**
 * やったことログの未入力。ログは週 1 回（work_logs.week_start は週の月曜）なので、週ごとに見る。
 *
 * - 締めの日：その週（月〜日）の最後の送る日（ふつうは金曜）。週がまるごと休みならその週は求めない
 * - 未入力：その週の行が 0 行（時間の多い少ないは見ない。承認済みかも見ない）
 * - 載せる週：今週と、その前の LOG_LOOKBACK_WEEKS 週のうち、締めの日が今日以前の週
 *   締めの日が今日なら「今日まで」、過ぎていれば「期限切れ N日」（暦の日数）
 * - 宛先：本人。締めの日の翌日から数えて 3 営業日以上（送る日の数）続いたら、直属の上長にも（lib/notify/recipients.ts）
 * - 書くことになっていない人・週は載せない（lib/notify/expected.ts）。オーナーには送らない
 */
import { and, gte, lte } from "drizzle-orm";
import { addDays, daysUntil, fmtDate, isoDate } from "@/lib/onoff/dates";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { notExpectedReason, type MemberFacts } from "../expected";
import { logRecipients } from "../recipients";
import { lastNotifyDayOfWeek, notifyDaysBetween, type NotifyDayFn } from "../reminder";

/** 今週より前に見る週の数。これより古い未入力は通知に出さない（台帳・承認で見る）。 */
export const LOG_LOOKBACK_WEEKS = 4;

/** today を含む週の月曜（UTC 0 時）。 */
function mondayOfDate(d: Date): Date {
  return addDays(d, -((d.getUTCDay() + 6) % 7));
}

/** 見る週の月曜（古い順）。 */
export function logWeeks(today: Date): Date[] {
  const thisWeek = mondayOfDate(today);
  return Array.from({ length: LOG_LOOKBACK_WEEKS + 1 }, (_, i) => addDays(thisWeek, (i - LOG_LOOKBACK_WEEKS) * 7));
}

/**
 * 行にする。filled は「メンバー id#週の月曜 'YYYY-MM-DD'」の集合（その週に 1 行でもある）。
 */
export function logItems(
  members: readonly NotifyMember[],
  facts: ReadonlyMap<number, MemberFacts>,
  filled: ReadonlySet<string>,
  today: Date,
  isDay: NotifyDayFn,
  logUrl: (week: string) => string,
): DigestItem[] {
  const out: DigestItem[] = [];
  for (const monday of logWeeks(today)) {
    const due = lastNotifyDayOfWeek(monday, isDay);
    if (!due || due > today) continue;
    const week = isoDate(monday);
    const label = `${fmtDate(monday)}〜${fmtDate(addDays(monday, 6))}の週`;
    const stage = due < today ? ({ kind: "overdue", days: daysUntil(today, due) } as const) : ({ kind: "today" } as const);
    const late = stage.kind === "overdue" ? notifyDaysBetween(due, today, isDay) : 0;
    for (const m of members) {
      if (filled.has(`${m.id}#${week}`)) continue;
      if (notExpectedReason(m, facts.get(m.id), week, isoDate(due)) !== null) continue;
      for (const to of logRecipients(m.id, late, members)) {
        const self = to === m.id;
        out.push({
          recipientMemberId: to,
          key: `log:${m.id}:${week}`,
          line: self ? label : `${m.name}　${label}`,
          url: self ? logUrl(week) : undefined,
          stage,
          sortKey: `${week}#${String(m.id).padStart(9, "0")}`,
        });
      }
    }
  }
  return out;
}

export function logBlockReason(m: Pick<NotifyMember, "isOwner">): string | null {
  return m.isOwner ? "オーナー" : null;
}

export const logsProvider: DigestProvider = {
  key: "logs",
  title: "やったことログの未入力",
  blockReason: logBlockReason,
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const { loadMemberFacts } = await import("../expected");
    const weeks = logWeeks(ctx.today);
    const W = schema.workLogs;
    const [rows, facts] = await Promise.all([
      db
        .selectDistinct({ memberId: W.memberId, weekStart: W.weekStart })
        .from(W)
        .where(and(gte(W.weekStart, isoDate(weeks[0])), lte(W.weekStart, isoDate(weeks[weeks.length - 1])))),
      loadMemberFacts(),
    ]);
    const filled = new Set(rows.map((r) => `${r.memberId}#${r.weekStart}`));
    return logItems(ctx.members, facts, filled, ctx.today, ctx.isNotifyDay, (week) => ctx.url(`/log?week=${week}`));
  },
};
