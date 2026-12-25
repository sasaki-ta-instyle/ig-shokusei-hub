/**
 * 目標シートの未入力。
 *
 * 期限は期ごとに 1 つ（periods.goal_due_date。管理 → 期で入れる。任意）。期限の無い期は何も載せない（誤りではない）。
 *
 * - 未入力：その期のシートの行が無い（/goals の一覧の「未記入」と同じ）。シートに「提出」の状態は無いので、
 *   1 度でも保存した人（記入中）は載せない。締めた期は載せない
 * - 期限の 7 日前・3 日前・当日に本人へ。過ぎたら毎朝、本人と直属の上長へ（lib/notify/reminder.ts・recipients.ts）
 * - 書くことになっていない人は載せない（lib/notify/expected.ts。在籍・グレード I・社員以外は期限の日で見る）
 * - 目標シートを出す範囲（GOAL_AUDIENCE）の外の人のシートは載せない（本人が開けないシートを、本人にも上長にも「未入力」と言わない）
 * - 受け取れないのは代表と、出す範囲の外の人（開けないページを知らせない）
 */
import { goalOpenTo, parseGoalAudience, type GoalAudience } from "@/lib/goals/audience";
import { fmtDate, isoDate, parseDate } from "@/lib/onoff/dates";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { notExpectedReason, type MemberFacts } from "../expected";
import { goalRecipients } from "../recipients";
import { reminderStage, type NotifyDayFn } from "../reminder";
import { OWNER_LABEL } from "@/lib/master-labels";

/** deadline = その期の目標シートの入力期限。null = 期限なし（何も載せない）。 */
export type GoalPeriodDue = { code: string; label: string; deadline: Date | null; closed: boolean };

/** filled は「メンバー id#期のコード」の集合（その期のシートの行がある）。 */
export function goalItems(
  periods: readonly GoalPeriodDue[],
  members: readonly NotifyMember[],
  facts: ReadonlyMap<number, MemberFacts>,
  filled: ReadonlySet<string>,
  today: Date,
  isDay: NotifyDayFn,
  sheetUrl: (memberId: number, code: string) => string,
  audience: GoalAudience,
): DigestItem[] {
  const out: DigestItem[] = [];
  for (const p of periods) {
    if (p.closed || p.deadline === null) continue;
    const stage = reminderStage(p.deadline, today, isDay);
    if (!stage) continue;
    const due = isoDate(p.deadline);
    const label = `${p.label}の目標シート（期限 ${fmtDate(p.deadline)}）`;
    for (const m of members) {
      if (filled.has(`${m.id}#${p.code}`)) continue;
      if (goalBlockReason(m, audience) !== null) continue;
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
  if (m.isOwner) return OWNER_LABEL;
  if (!goalOpenTo({ isAdmin: m.isAdmin, isOwner: m.isOwner }, audience)) return "目標シートを出す範囲の外";
  return null;
}

/** 期限のある期（締めたかどうか付き）。期限の無い期は読まない。 */
async function loadGoalDeadlines(): Promise<GoalPeriodDue[]> {
  const { db, schema } = await import("@/db/client");
  const { eq, isNotNull } = await import("drizzle-orm");
  const P = schema.periods;
  const rows = await db
    .select({ code: P.code, label: P.label, goalDueDate: P.goalDueDate, closedCode: schema.goalPeriodClosures.periodCode })
    .from(P)
    .leftJoin(schema.goalPeriodClosures, eq(schema.goalPeriodClosures.periodCode, P.code))
    .where(isNotNull(P.goalDueDate));
  return rows.map((r) => {
    const deadline = parseDate(r.goalDueDate);
    if (!deadline) throw new Error(`periods.goal_due_date が日付として読めません（期 ${r.code}）`);
    return { code: r.code, label: r.label, deadline, closed: r.closedCode !== null };
  });
}

export const goalsProvider: DigestProvider = {
  key: "goals",
  title: "目標シートの未入力",
  blockReason: (m) => goalBlockReason(m, parseGoalAudience(process.env.GOAL_AUDIENCE)),
  async collect(ctx) {
    const audience = parseGoalAudience(process.env.GOAL_AUDIENCE);
    const periods = await loadGoalDeadlines();
    if (!periods.length) return [];
    const { db, schema } = await import("@/db/client");
    const { inArray } = await import("drizzle-orm");
    const { loadMemberFacts } = await import("../expected");
    const codes = periods.map((p) => p.code);
    const [rows, facts] = await Promise.all([
      db.select({ memberId: schema.goalSheets.memberId, periodCode: schema.goalSheets.periodCode }).from(schema.goalSheets).where(inArray(schema.goalSheets.periodCode, codes)),
      loadMemberFacts(),
    ]);
    const filled = new Set(rows.map((r) => `${r.memberId}#${r.periodCode}`));
    return goalItems(periods, ctx.members, facts, filled, ctx.today, ctx.isNotifyDay, (id, code) => ctx.url(`/goals/${id}?period=${encodeURIComponent(code)}`), audience);
  },
};
