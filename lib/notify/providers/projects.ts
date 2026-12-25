/**
 * プロジェクトの終了日（アーカイブしていないもの。プロジェクトに「完了」のステータスは無く、終わったらアーカイブする）。
 * 終了日の 7 日前・3 日前・当日に主へ、過ぎたら毎朝、主とそのプロジェクトの職制の職制長・上長へ（lib/notify/reminder.ts・recipients.ts）。
 * 非公開のプロジェクトは、宛先ごとに lib/authz の project.view を通った人にだけ送る（見られない人には名前も出さない）。
 */
import { and, asc, isNull, lt, ne } from "drizzle-orm";
import type { ProjectStatus } from "@/db/schema";
import type { ProjectRef } from "@/lib/authz";
import { fmtDate, isoDate, parseDate } from "@/lib/onoff/dates";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { loadProjectRefs } from "../project-refs";
import { projectRecipients } from "../recipients";
import { reminderHorizon, reminderStage, type NotifyDayFn } from "../reminder";
import { canSeeProject } from "../visibility";

export type DueProject = { id: number; name: string; shokuseiId: number; status: ProjectStatus; archived: boolean; endDate: Date; ownerMemberId: number | null; ref: ProjectRef };

export function projectItems(projects: readonly DueProject[], members: readonly NotifyMember[], today: Date, isDay: NotifyDayFn, projectUrl: (id: number) => string): DigestItem[] {
  const out: DigestItem[] = [];
  for (const p of projects) {
    if (p.status === "archived" || p.archived) continue;
    const stage = reminderStage(p.endDate, today, isDay);
    if (!stage) continue;
    const visibleTo = canSeeProject(p.ref);
    for (const id of projectRecipients(stage, p, members)) {
      out.push({
        recipientMemberId: id,
        key: `project:${p.id}`,
        line: `${fmtDate(p.endDate)}　プロジェクト「${p.name}」`,
        url: projectUrl(p.id),
        stage,
        sortKey: `${isoDate(p.endDate)}#${String(p.id).padStart(9, "0")}`,
        visibleTo,
      });
    }
  }
  return out;
}

export const projectsProvider: DigestProvider = {
  key: "projects",
  title: "プロジェクトの終了日",
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const P = schema.projects;
    const rows = await db
      .select({ id: P.id, name: P.name, shokuseiId: P.shokuseiId, status: P.status, endDate: P.endDate, ownerMemberId: P.ownerMemberId, isPrivate: P.isPrivate, archivedAt: P.archivedAt })
      .from(P)
      .where(and(ne(P.status, "archived"), isNull(P.archivedAt), lt(P.endDate, isoDate(reminderHorizon(ctx.today, ctx.isNotifyDay)))))
      .orderBy(asc(P.endDate), asc(P.id));
    const refs = await loadProjectRefs(rows);
    const projects = rows.flatMap((r) => {
      const endDate = parseDate(r.endDate);
      const ref = refs.get(r.id);
      return endDate && ref ? [{ id: r.id, name: r.name, shokuseiId: r.shokuseiId, status: r.status, archived: r.archivedAt !== null, endDate, ownerMemberId: r.ownerMemberId, ref }] : [];
    });
    return projectItems(projects, ctx.members, ctx.today, ctx.isNotifyDay, (id) => ctx.url(`/p/${id}`));
  },
};
