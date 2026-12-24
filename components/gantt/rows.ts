/**
 * ガントの行を作る（純関数。サーバ・クライアントどちらからも使える）。
 * - プロジェクトの期間：開始・終了があればそれ（片方だけならその 1 日）。無ければタスクの範囲から出す（derived、ドラッグ不可）
 * - タスクの期間：開始〜締め切り（片方だけならその 1 日）
 * - プロジェクトにもタスクにも日付が無いプロジェクトは、最後の「日付未設定」グループに並べる
 */
import type { TaskStatus } from "@/db/schema";
import { isTaskClosed } from "@/lib/status";
export type GanttRow = {
  key: string;
  kind: "group" | "project" | "task";
  entityId: number;
  parentKey: string | null;
  depth: number;
  label: string;
  /** 名前の前に出すアイコン（lib/item-icons.ts のキー）。 */
  icon?: string | null;
  /** 職制のまとまりの色（shokusei.color。"default"・無しは色なし。lib/org/colors.ts）。 */
  color?: string | null;
  sublabel?: string;
  /** sublabel の人が外部の人（members.is_external）。名前の横に「外部」の印を出す。外部でなければ付けない。 */
  external?: boolean;
  href?: string;
  start: string | null;
  end: string | null;
  /** タスクから出した期間（直接は動かせない）。 */
  derived?: boolean;
  editable: boolean;
  overdue: boolean;
  done: boolean;
};

export type GanttProjectIn = {
  id: number;
  name: string;
  icon?: string | null;
  shokuseiId: number;
  startDate: string | null;
  endDate: string | null;
  status: string;
  sublabel?: string;
  /** プロパティ（期間）を動かせるか（project.editProps）。 */
  canEditProps: boolean;
  /** タスクを動かせるか（project.editContent）。 */
  canEditContent: boolean;
};

export type GanttTaskIn = {
  id: number;
  projectId: number;
  title: string;
  icon?: string | null;
  startDate: string | null;
  dueDate: string | null;
  status: TaskStatus;
  sublabel?: string;
  /** 担当（sublabel の人）が外部の人。 */
  external?: boolean;
};

function span(a: string | null, b: string | null): { start: string; end: string } | null {
  const s = a ?? b;
  const e = b ?? a;
  if (!s || !e) return null;
  return s <= e ? { start: s, end: e } : { start: e, end: s };
}

export function buildGanttRows(input: {
  groups: { id: number; name: string; href?: string; color?: string | null }[] | null;
  projects: GanttProjectIn[];
  tasks: GanttTaskIn[];
  today: string;
}): GanttRow[] {
  const { today } = input;
  const tasksBy = new Map<number, GanttTaskIn[]>();
  for (const t of input.tasks) {
    const l = tasksBy.get(t.projectId);
    if (l) l.push(t);
    else tasksBy.set(t.projectId, [t]);
  }

  const projectBlock = (p: GanttProjectIn, parentKey: string | null, depth: number): GanttRow[] => {
    const ts = tasksBy.get(p.id) ?? [];
    const taskRows: GanttRow[] = ts.map((t) => {
      const r = span(t.startDate, t.dueDate);
      const done = isTaskClosed(t.status); // 完了・中止は終わった表示
      return {
        key: `t:${t.id}`,
        kind: "task",
        entityId: t.id,
        parentKey: `p:${p.id}`,
        depth: depth + 1,
        label: t.title,
        icon: t.icon ?? null,
        sublabel: t.sublabel,
        ...(t.external ? { external: true } : {}),
        href: `/p/${p.id}`,
        start: r?.start ?? null,
        end: r?.end ?? null,
        editable: p.canEditContent && r !== null,
        overdue: !done && t.dueDate !== null && t.dueDate < today,
        done,
      };
    });
    let range = span(p.startDate, p.endDate);
    let derived = false;
    if (!range) {
      const dated = taskRows.filter((t) => t.start && t.end);
      if (dated.length > 0) {
        range = {
          start: dated.map((t) => t.start!).sort()[0],
          end: dated.map((t) => t.end!).sort().at(-1)!,
        };
        derived = true;
      }
    }
    const archived = p.status === "archived";
    return [
      {
        key: `p:${p.id}`,
        kind: "project",
        entityId: p.id,
        parentKey,
        depth,
        label: p.name,
        icon: p.icon ?? null,
        sublabel: p.sublabel,
        href: `/p/${p.id}`,
        start: range?.start ?? null,
        end: range?.end ?? null,
        derived,
        editable: p.canEditProps && !derived && range !== null,
        overdue: !archived && p.endDate !== null && p.endDate < today,
        done: archived,
      },
      ...taskRows,
    ];
  };

  const dated = input.projects.filter(
    (p) => span(p.startDate, p.endDate) || (tasksBy.get(p.id) ?? []).some((t) => span(t.startDate, t.dueDate)),
  );
  const undated = input.projects.filter((p) => !dated.includes(p));

  const out: GanttRow[] = [];
  if (input.groups) {
    for (const g of input.groups) {
      const ps = dated.filter((p) => p.shokuseiId === g.id);
      if (ps.length === 0) continue;
      const children = ps.flatMap((p) => projectBlock(p, `s:${g.id}`, 1));
      const starts = children.filter((c) => c.kind === "project" && c.start).map((c) => c.start!);
      const ends = children.filter((c) => c.kind === "project" && c.end).map((c) => c.end!);
      out.push({
        key: `s:${g.id}`,
        kind: "group",
        entityId: g.id,
        parentKey: null,
        depth: 0,
        label: g.name,
        href: g.href,
        ...(g.color ? { color: g.color } : {}),
        start: starts.sort()[0] ?? null,
        end: ends.sort().at(-1) ?? null,
        derived: true,
        editable: false,
        overdue: false,
        done: false,
      });
      out.push(...children);
    }
  } else {
    out.push(...dated.flatMap((p) => projectBlock(p, null, 0)));
  }
  if (undated.length > 0) {
    out.push({
      key: "undated",
      kind: "group",
      entityId: 0,
      parentKey: null,
      depth: 0,
      label: "日付未設定",
      start: null,
      end: null,
      editable: false,
      overdue: false,
      done: false,
    });
    out.push(...undated.flatMap((p) => projectBlock(p, "undated", 1)));
  }
  return out;
}
