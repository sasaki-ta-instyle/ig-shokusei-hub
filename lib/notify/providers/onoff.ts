/**
 * 入退社の手順（期限切れと、今日が期日の未完了の手順。進行中の案件だけ）。
 * 宛先は担当者。担当者未定なら、その担当区分に入っている全員。
 * 受け取るのは「労務・総務」の印のある人だけ（管理者でも印が無ければ送らない。オーナーには送らない）。/onoff を開ける範囲（onoff.use）とは別。
 */
import { and, asc, eq, lte } from "drizzle-orm";
import type { HrCaseKind } from "@/db/schema";
import { fmtDate, isoDate } from "@/lib/onoff/dates";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";

export type OnoffStep = { id: number; caseId: number; title: string; dueDate: Date; assigneeId: number | null; teamId: number; caseKind: HrCaseKind; caseName: string };

/** 入退社の手順を受け取れない理由（受け取れるなら null）。 */
export function onoffBlockReason(m: Pick<NotifyMember, "isBackoffice" | "isOwner">): string | null {
  if (m.isOwner) return "オーナー";
  if (!m.isBackoffice) return "労務・総務の印なし";
  return null;
}

/** 期日が今日まで（期限切れ・今日）の手順だけを行にする。並びは steps の順のまま sortKey にする。 */
export function onoffItems(steps: readonly OnoffStep[], teamMembers: readonly { teamId: number; memberId: number }[], today: Date, caseUrl: (caseId: number) => string): DigestItem[] {
  const out: DigestItem[] = [];
  steps.forEach((s, i) => {
    if (s.dueDate > today) return;
    const to = s.assigneeId !== null ? [s.assigneeId] : teamMembers.filter((x) => x.teamId === s.teamId).map((x) => x.memberId);
    for (const id of to) {
      out.push({
        recipientMemberId: id,
        key: `step:${s.id}`,
        line: `${fmtDate(s.dueDate)}　${s.title}（${s.caseKind === "JOIN" ? "入社" : "退職"}・${s.caseName}）`,
        url: caseUrl(s.caseId),
        overdue: s.dueDate < today,
        sortKey: `${isoDate(s.dueDate)}#${String(i).padStart(6, "0")}`,
      });
    }
  });
  return out;
}

export const onoffProvider: DigestProvider = {
  key: "onoff",
  title: "入退社の手順（期限切れ・今日まで）",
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
        .where(and(eq(T.status, "TODO"), eq(C.status, "ACTIVE"), lte(T.dueDate, ctx.today)))
        .orderBy(asc(T.dueDate), asc(T.caseId), asc(T.sortOrder), asc(T.id)),
      db.select().from(schema.hrTeamMembers),
    ]);
    const steps = rows.flatMap((r) => (r.dueDate ? [{ ...r, dueDate: r.dueDate }] : []));
    return onoffItems(steps, teamMembers, ctx.today, (id) => ctx.url(`/onoff/cases/${id}`));
  },
};
