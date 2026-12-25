/**
 * 入退社の手順（未完了の手順。進行中の案件だけ）。期日の 7 日前・3 日前・当日と、過ぎたら毎朝（lib/notify/reminder.ts）。
 * 宛先は担当者。担当者未定なら、その担当区分に入っている全員。期限切れでも宛先は足さない（上長には送らない。lib/notify/recipients.ts）。
 * 受け取るのは「労務・総務」の印のある人だけ（管理者でも印が無ければ送らない。代表には送らない）。/onoff を開ける範囲（onoff.use）とは別。
 */
import { and, asc, eq, lt } from "drizzle-orm";
import type { HrCaseKind } from "@/db/schema";
import { fmtDate, isoDate } from "@/lib/onoff/dates";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { onoffRecipients } from "../recipients";
import { reminderHorizon, reminderStage, type NotifyDayFn } from "../reminder";
import { OWNER_LABEL } from "@/lib/master-labels";

export type OnoffStep = { id: number; caseId: number; title: string; dueDate: Date; assigneeId: number | null; teamId: number; caseKind: HrCaseKind; caseName: string };

/** 入退社の手順を受け取れない理由（受け取れるなら null）。 */
export function onoffBlockReason(m: Pick<NotifyMember, "isBackoffice" | "isOwner">): string | null {
  if (m.isOwner) return OWNER_LABEL;
  if (!m.isBackoffice) return "労務・総務の印なし";
  return null;
}

/** 載せる段のある手順を行にする。並びは期日 → steps の順。 */
export function onoffItems(steps: readonly OnoffStep[], teamMembers: readonly { teamId: number; memberId: number }[], today: Date, isDay: NotifyDayFn, caseUrl: (caseId: number) => string): DigestItem[] {
  const out: DigestItem[] = [];
  steps.forEach((s, i) => {
    const stage = reminderStage(s.dueDate, today, isDay);
    if (!stage) return;
    for (const id of onoffRecipients(s, teamMembers)) {
      out.push({
        recipientMemberId: id,
        key: `step:${s.id}`,
        line: `${fmtDate(s.dueDate)}　${s.title}（${s.caseKind === "JOIN" ? "入社" : "退職"}・${s.caseName}）`,
        url: caseUrl(s.caseId),
        stage,
        sortKey: `${isoDate(s.dueDate)}#${String(i).padStart(6, "0")}`,
      });
    }
  });
  return out;
}

export const onoffProvider: DigestProvider = {
  key: "onoff",
  title: "入退社の手順",
  blockReason: onoffBlockReason,
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const T = schema.hrCaseTasks;
    const C = schema.hrCases;
    const [rows, teamMembers] = await Promise.all([
      db
        .select({ id: T.id, caseId: T.caseId, title: T.title, dueDate: T.dueDate, assigneeId: T.assigneeId, teamId: T.teamId, caseKind: C.kind, caseName: C.name })
        .from(T)
        .innerJoin(C, eq(C.id, T.caseId))
        .where(and(eq(T.status, "TODO"), eq(C.status, "ACTIVE"), lt(T.dueDate, reminderHorizon(ctx.today, ctx.isNotifyDay))))
        .orderBy(asc(T.dueDate), asc(T.caseId), asc(T.sortOrder), asc(T.id)),
      db.select().from(schema.hrTeamMembers),
    ]);
    const steps = rows.flatMap((r) => (r.dueDate ? [{ ...r, dueDate: r.dueDate }] : []));
    return onoffItems(steps, teamMembers, ctx.today, ctx.isNotifyDay, (id) => ctx.url(`/onoff/cases/${id}`));
  },
};
