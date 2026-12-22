/**
 * 目標シートの未入力。
 *
 * まだ PROVIDERS に入れていない：目標シートには入力の期限が無い（periods・goal_sheets・goal_period_closures のどれにも期限の列が無い）。
 * 期限をどこに持つかが決まるまで、collect は止める（黙って期限を作らない）。決まったら loadGoalDeadlines を実装し、registry に 1 行足す。
 *
 * 決まっていること（純関数 goalItems。テストで固定）：
 * - 未入力：その期のシートの行が無い（/goals の一覧の「未記入」と同じ）。締めた期は載せない
 * - 期限の 7 日前・3 日前・当日に本人へ。過ぎたら毎朝、本人と直属の上長へ（lib/notify/reminder.ts・recipients.ts）
 * - 書くことになっていない人は載せない（lib/notify/expected.ts。在籍・グレード I・社員以外は期限の日で見る）
 * - 受け取れないのはオーナーと、目標シートを出す範囲（GOAL_AUDIENCE）の外の人（開けないページを知らせない）
 */
import { goalOpenTo, parseGoalAudience, type GoalAudience } from "@/lib/goals/audience";
import { fmtDate, isoDate } from "@/lib/onoff/dates";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { notExpectedReason, type MemberFacts } from "../expected";
import { goalRecipients } from "../recipients";
import { reminderStage, type NotifyDayFn } from "../reminder";

export type GoalPeriodDue = { code: string; label: string; deadline: Date; closed: boolean };

/** filled は「メンバー id#期のコード」の集合（その期のシートの行がある）。 */
export function goalItems(
  periods: readonly GoalPeriodDue[],
  members: readonly NotifyMember[],
  facts: ReadonlyMap<number, MemberFacts>,
  filled: ReadonlySet<string>,
  today: Date,
  isDay: NotifyDayFn,
  sheetUrl: (memberId: number, code: string) => string,
): DigestItem[] {
  const out: DigestItem[] = [];
  for (const p of periods) {
    if (p.closed) continue;
    const stage = reminderStage(p.deadline, today, isDay);
    if (!stage) continue;
    const due = isoDate(p.deadline);
    const label = `${p.label}の目標シート（期限 ${fmtDate(p.deadline)}）`;
    for (const m of members) {
      if (filled.has(`${m.id}#${p.code}`)) continue;
      if (notExpectedReason(m, facts.get(m.id), due, due) !== null) continue;
      for (const to of goalRecipients(stage, m.id, members)) {
        const self = to === m.id;
        out.push({
          recipientMemberId: to,
          key: `goal:${m.id}:${p.code}`,
          line: self ? label : `${m.name}　${label}`,
          url: sheetUrl(m.id, p.code),
          stage,
          sortKey: `${due}#${p.code}#${String(m.id).padStart(9, "0")}`,
        });
      }
    }
  }
  return out;
}

export function goalBlockReason(m: Pick<NotifyMember, "isOwner" | "isAdmin">, audience: GoalAudience): string | null {
  if (m.isOwner) return "オーナー";
  if (!goalOpenTo({ isAdmin: m.isAdmin, isOwner: m.isOwner }, audience)) return "目標シートを出す範囲の外";
  return null;
}

/** 期ごとの入力の期限。持ち場がまだ無い（ファイル冒頭）。 */
async function loadGoalDeadlines(): Promise<GoalPeriodDue[]> {
  throw new Error("目標シートの入力期限の持ち場がありません（docs/spec.md §10「目標シートの未入力」）");
}

export const goalsProvider: DigestProvider = {
  key: "goals",
  title: "目標シートの未入力",
  blockReason: (m) => goalBlockReason(m, parseGoalAudience(process.env.GOAL_AUDIENCE)),
  async collect(ctx) {
    const periods = await loadGoalDeadlines();
    const { db, schema } = await import("@/db/client");
    const { inArray } = await import("drizzle-orm");
    const { loadMemberFacts } = await import("../expected");
    const codes = periods.map((p) => p.code);
    const [rows, facts] = await Promise.all([
      codes.length
        ? db.select({ memberId: schema.goalSheets.memberId, periodCode: schema.goalSheets.periodCode }).from(schema.goalSheets).where(inArray(schema.goalSheets.periodCode, codes))
        : Promise.resolve([]),
      loadMemberFacts(),
    ]);
    const filled = new Set(rows.map((r) => `${r.memberId}#${r.periodCode}`));
    return goalItems(periods, ctx.members, facts, filled, ctx.today, ctx.isNotifyDay, (id, code) => ctx.url(`/goals/${id}?period=${encodeURIComponent(code)}`));
  },
};
