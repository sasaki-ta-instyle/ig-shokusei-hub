/**
 * 終了日を過ぎたプロジェクト（終了日 < 今日。アーカイブしていないもの。プロジェクトに「完了」のステータスは無く、終わったらアーカイブする）。
 * 宛先はプロジェクトの主と、そのプロジェクトの職制の職制長・上長（役割が chief / lead で、主か兼務でその職制にいる人）。
 * 非公開のプロジェクトは、宛先ごとに lib/authz の project.view を通った人にだけ送る（見られない人には名前も出さない）。
 */
import { and, asc, isNull, lt, ne } from "drizzle-orm";
import type { ProjectStatus } from "@/db/schema";
import type { ProjectRef } from "@/lib/authz";
import { fmtDate, isoDate, parseDate } from "@/lib/onoff/dates";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { loadProjectRefs } from "../project-refs";
import { canSeeProject } from "../visibility";

export type OverdueProject = { id: number; name: string; shokuseiId: number; status: ProjectStatus; archived: boolean; endDate: Date; ownerMemberId: number | null; ref: ProjectRef };

/** 職制長・上長（その職制にいる chief / lead）。 */
export function shokuseiLeaders(members: readonly NotifyMember[], shokuseiId: number): number[] {
  return members.filter((m) => (m.role === "chief" || m.role === "lead") && m.shokuseiIds.includes(shokuseiId)).map((m) => m.id);
}

export function projectItems(projects: readonly OverdueProject[], members: readonly NotifyMember[], today: Date, projectUrl: (id: number) => string): DigestItem[] {
  const out: DigestItem[] = [];
  for (const p of projects) {
    if (p.status === "archived" || p.archived || !(p.endDate < today)) continue;
    const to = new Set<number>(shokuseiLeaders(members, p.shokuseiId));
    if (p.ownerMemberId !== null) to.add(p.ownerMemberId);
    const visibleTo = canSeeProject(p.ref);
    for (const id of to) {
      out.push({
        recipientMemberId: id,
        key: `project:${p.id}`,
        line: `${fmtDate(p.endDate)}　${p.name}`,
        url: projectUrl(p.id),
        overdue: true,
        sortKey: `${isoDate(p.endDate)}#${String(p.id).padStart(9, "0")}`,
        visibleTo,
      });
    }
  }
  return out;
}

export const projectsProvider: DigestProvider = {
  key: "projects",
  title: "終了日を過ぎたプロジェクト",
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const P = schema.projects;
    const rows = await db
      .select({ id: P.id, name: P.name, shokuseiId: P.shokuseiId, status: P.status, endDate: P.endDate, ownerMemberId: P.ownerMemberId, isPrivate: P.isPrivate, archivedAt: P.archivedAt })
      .from(P)
      .where(and(ne(P.status, "archived"), isNull(P.archivedAt), lt(P.endDate, isoDate(ctx.today))))
      .orderBy(asc(P.endDate), asc(P.id));
    const refs = await loadProjectRefs(rows);
    const projects = rows.flatMap((r) => {
      const endDate = parseDate(r.endDate);
      const ref = refs.get(r.id);
      return endDate && ref ? [{ id: r.id, name: r.name, shokuseiId: r.shokuseiId, status: r.status, archived: r.archivedAt !== null, endDate, ownerMemberId: r.ownerMemberId, ref }] : [];
    });
    return projectItems(projects, ctx.members, ctx.today, (id) => ctx.url(`/p/${id}`));
  },
};
