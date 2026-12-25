/**
 * やったことログの未入力。ログは週 1 回（work_logs.week_start は週の月曜）なので、週ごとに見る。
 *
 * - 締めの日：その週（月〜日）の最後の送る日（ふつうは金曜）。週がまるごと休みならその週は求めない
 * - 未入力：その週の行が 0 行（時間の多い少ないは見ない。承認済みかも見ない）
 * - 載せるのは締めの日の朝だけ（「今日まで」）。過ぎた週は期限切れとして毎朝は出さない（台帳・承認で見る）
 * - 宛先：本人だけ（上長には送らない）
 * - 書くことになっていない人・週は載せない（lib/notify/expected.ts）。代表には送らない
 */
import { eq } from "drizzle-orm";
import { addDays, fmtDate, isoDate } from "@/lib/onoff/dates";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { notExpectedReason, type MemberFacts } from "../expected";
import { lastNotifyDayOfWeek, type NotifyDayFn } from "../reminder";
import { OWNER_LABEL } from "@/lib/master-labels";

/** today を含む週の月曜（UTC 0 時）。 */
export function mondayOf(today: Date): Date {
  return addDays(today, -((today.getUTCDay() + 6) % 7));
}

/**
 * 行にする。filled は「メンバー id#週の月曜 'YYYY-MM-DD'」の集合（その週に 1 行でもある）。
 * 今日が今週の締めの日でなければ何も出さない。
 */
export function logItems(
  members: readonly NotifyMember[],
  facts: ReadonlyMap<number, MemberFacts>,
  filled: ReadonlySet<string>,
  today: Date,
  isDay: NotifyDayFn,
  logUrl: (week: string) => string,
): DigestItem[] {
  const monday = mondayOf(today);
  const due = lastNotifyDayOfWeek(monday, isDay);
  if (!due || isoDate(due) !== isoDate(today)) return [];
  const week = isoDate(monday);
  const label = `${fmtDate(monday)}〜${fmtDate(addDays(monday, 6))}の週`;
  const out: DigestItem[] = [];
  for (const m of members) {
    if (filled.has(`${m.id}#${week}`)) continue;
    if (notExpectedReason(m, facts.get(m.id), week, isoDate(due)) !== null) continue;
    out.push({
      recipientMemberId: m.id,
      key: `log:${m.id}:${week}`,
      line: label,
      url: logUrl(week),
      stage: { kind: "today" },
      sortKey: `${week}#${String(m.id).padStart(9, "0")}`,
    });
  }
  return out;
}

export function logBlockReason(m: Pick<NotifyMember, "isOwner">): string | null {
  return m.isOwner ? OWNER_LABEL : null;
}

export const logsProvider: DigestProvider = {
  key: "logs",
  title: "やったことログの未入力",
  blockReason: logBlockReason,
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const { loadMemberFacts } = await import("../expected");
    const week = isoDate(mondayOf(ctx.today));
    const W = schema.workLogs;
    const [rows, facts] = await Promise.all([
      db
        .selectDistinct({ memberId: W.memberId, weekStart: W.weekStart })
        .from(W)
        .where(eq(W.weekStart, week)),
      loadMemberFacts(),
    ]);
    const filled = new Set(rows.map((r) => `${r.memberId}#${r.weekStart}`));
    return logItems(ctx.members, facts, filled, ctx.today, ctx.isNotifyDay, (w) => ctx.url(`/log?week=${w}`));
  },
};
