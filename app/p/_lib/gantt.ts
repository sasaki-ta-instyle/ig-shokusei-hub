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
    /** 担当の名前と外部かどうか（members.is_external だけで決める）。 */
    members: readonly { id: number; name: string; isExternal: boolean }[];
    companyName: (id: number | null) => string | null;
    today: string;
  },
): GanttRow[] {
  const memberById = new Map(input.members.map((m) => [m.id, m]));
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
      sublabel: (t.assigneeMemberId === null ? undefined : memberById.get(t.assigneeMemberId)?.name) ?? undefined,
      external: t.assigneeMemberId !== null && memberById.get(t.assigneeMemberId)?.isExternal === true,
    })),
    today: input.today,
  });
}
