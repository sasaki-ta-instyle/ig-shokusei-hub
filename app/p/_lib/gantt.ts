/** ガントの行をサーバで組み立てる（権限は can で行ごとに決める）。 */
import "server-only";
import { can, type Actor } from "@/lib/authz";
import { buildGanttRows, type GanttRow } from "@/components/gantt/rows";
import { refOf, type ProjectWithMembers, type TaskRow } from "./data";
export { ganttSortGetters } from "./gantt-sort";


export function ganttRowsFor(
  actor: Actor,
  input: {
    groups: { id: number; name: string; code: string; color?: string }[] | null;
    projects: ProjectWithMembers[];
    tasks: TaskRow[];
    memberName: (id: number | null) => string | null;
    companyName: (id: number | null) => string | null;
    today: string;
  },
): GanttRow[] {
  return buildGanttRows({
    groups: input.groups?.map((g) => ({ id: g.id, name: g.name, href: `/db/${g.code}`, color: g.color })) ?? null,
    projects: input.projects.map((p) => ({
      id: p.id,
      name: p.name,
      icon: p.icon,
      shokuseiId: p.shokuseiId,
      startDate: p.startDate,
      endDate: p.endDate,
      status: p.status,
      sublabel: input.companyName(p.companyId) ?? undefined,
      canEditProps: can(actor, "project.editProps", refOf(p)),
      canEditContent: can(actor, "project.editContent", refOf(p)),
    })),
    tasks: input.tasks.map((t) => ({
      id: t.id,
      projectId: t.projectId,
      title: t.title,
      icon: t.icon,
      startDate: t.startDate,
      dueDate: t.dueDate,
      status: t.status,
      sublabel: input.memberName(t.assigneeMemberId) ?? undefined,
    })),
    today: input.today,
  });
}
