/**
 * 会社DB のガントの行（純関数）。部品は全体ガント・職制 DB と同じ components/gantt/Gantt で、ここは行を作るだけ。
 * - 行：大分類 → プロジェクト → タスク。会社DB は読み取り専用なので、どの行も動かせない（editable: false）
 * - タスクのバー：開始と期日があれば開始〜期日。期日だけならその 1 日。期日が無いタスクはバーなし（行は出す）
 * - プロジェクトのバー：出しているタスクのバーの最も早い日〜最も遅い日
 * - 色：完了・停止は「完了」、期日切れは「締め切り超過」、それ以外はプロジェクト／タスクの色（components/gantt の決まり）
 * - 出すプロジェクトは、絞り込んだタスクが 1 件以上あるものだけ。バーの無いプロジェクトは最後の「期日未設定」にまとめる
 * - PJ の無いタスク（PJ ID が空、またはプロジェクトの行に無い PJ ID）は「PJなし」のまとまりに入れる
 */
import type { GanttRow } from "@/components/gantt/rows";
import type { SortValue } from "@/lib/table-sort";
import { CLOSED_STATUSES, isClosed, isOverdue } from "./view";
import { statusRank } from "./sort";

export type CompanyGanttProject = {
  id: number;
  pjId: string;
  name: string;
  division: string | null;
  status: string | null;
  sortOrder: number;
  /** 名前の横に出す文字（責任者など）。 */
  sublabel?: string;
  /** 責任者が外部の人（members.is_external）。 */
  external?: boolean;
  /** 職制の色（職制ハブの shokusei.color。名前の前に色の点を出す）。 */
  color?: string | null;
};

export type CompanyGanttTask = {
  id: number;
  pjId: string | null;
  title: string;
  startDate: string | null;
  dueDate: string | null;
  status: string | null;
  inArchiveTab: boolean;
  sublabel?: string;
  /** 担当が外部の人（members.is_external）。 */
  external?: boolean;
};

export type DateRange = { start: string; end: string };

/** タスクのバーの期間。期日が無ければ null。開始が期日より後なら入れ替える。 */
export function sheetTaskSpan(t: Pick<CompanyGanttTask, "startDate" | "dueDate">): DateRange | null {
  if (t.dueDate === null) return null;
  const s = t.startDate ?? t.dueDate;
  return s <= t.dueDate ? { start: s, end: t.dueDate } : { start: t.dueDate, end: s };
}

/** PJ ID ごとの、タスクのバーの最も早い日〜最も遅い日。 */
export function sheetProjectRanges(tasks: readonly Pick<CompanyGanttTask, "pjId" | "startDate" | "dueDate">[]): Map<string, DateRange> {
  const out = new Map<string, DateRange>();
  for (const t of tasks) {
    if (t.pjId === null) continue;
    const r = sheetTaskSpan(t);
    if (!r) continue;
    const cur = out.get(t.pjId);
    out.set(t.pjId, cur ? { start: r.start < cur.start ? r.start : cur.start, end: r.end > cur.end ? r.end : cur.end } : r);
  }
  return out;
}

/** ガントの「並び」の選択肢。column は USER_SORT_COLUMNS.companyGantt の列。 */
export const COMPANY_GANTT_SORT_OPTIONS = [
  { column: "sortOrder", label: "既定" },
  { column: "startDate", label: "開始日" },
  { column: "endDate", label: "期日" },
  { column: "pjId", label: "PJ ID" },
  { column: "name", label: "名前" },
  { column: "status", label: "状態" },
] as const;

/** 「並び」の値。開始日・期日は絞り込んだタスクから出したバーの両端。 */
export function companyGanttSortGetters<P extends Pick<CompanyGanttProject, "pjId" | "name" | "status">>(
  ranges: ReadonlyMap<string, DateRange>,
): Record<(typeof COMPANY_GANTT_SORT_OPTIONS)[number]["column"], (p: P) => SortValue> {
  return {
    sortOrder: () => 0,
    startDate: (p) => ranges.get(p.pjId)?.start ?? null,
    endDate: (p) => ranges.get(p.pjId)?.end ?? null,
    pjId: (p) => p.pjId,
    name: (p) => p.name,
    status: (p) => statusRank(p.status),
  };
}

export const NO_DIVISION_LABEL = "大分類なし";
export const NO_PJ_LABEL = "PJなし";
export const UNDATED_LABEL = "期日未設定";

/**
 * 行を作る。projects は並べ替えた後の順（大分類の中でこの順に並ぶ。大分類の順はスプレッドシートの順＝sortOrder の小さい順）。
 * tasks は絞り込んだ後のタスク（スプレッドシートの順）。projectHref は PJ ID（PJ なしは null）→ 開くリンク。
 */
export function buildCompanyGanttRows(input: {
  projects: readonly CompanyGanttProject[];
  tasks: readonly CompanyGanttTask[];
  today: string;
  projectHref?: (pjId: string | null) => string | undefined;
}): GanttRow[] {
  const { today } = input;
  const known = new Set(input.projects.map((p) => p.pjId));
  const tasksBy = new Map<string | null, CompanyGanttTask[]>();
  for (const t of input.tasks) {
    const k = t.pjId !== null && known.has(t.pjId) ? t.pjId : null;
    const l = tasksBy.get(k);
    if (l) l.push(t);
    else tasksBy.set(k, [t]);
  }

  type Block = { project: GanttRow; tasks: GanttRow[] };
  const block = (
    key: string,
    entityId: number,
    label: string,
    pjId: string | null,
    status: string | null,
    sublabel: string | undefined,
    ts: CompanyGanttTask[],
    color?: string | null,
    external?: boolean,
  ): Block => {
    const href = input.projectHref?.(pjId);
    const taskRows: GanttRow[] = ts.map((t) => {
      const r = sheetTaskSpan(t);
      return {
        key: `t:${t.id}`,
        kind: "task",
        entityId: t.id,
        parentKey: key,
        depth: 0, // 後で直す
        label: t.title || "（名前なし）",
        sublabel: t.sublabel,
        ...(t.external ? { external: true } : {}),
        href: input.projectHref?.(t.pjId), // PJなしのまとまりでも、タスクは自分の PJ ID で開く
        start: r?.start ?? null,
        end: r?.end ?? null,
        editable: false,
        overdue: isOverdue(t, today),
        done: isClosed(t),
      };
    });
    const starts = taskRows.filter((r) => r.start).map((r) => r.start!).sort();
    const ends = taskRows.filter((r) => r.end).map((r) => r.end!).sort();
    const done = status !== null && CLOSED_STATUSES.has(status);
    return {
      project: {
        key,
        kind: "project",
        entityId,
        parentKey: null,
        depth: 0,
        label: label || "（名前なし）",
        sublabel,
        ...(external ? { external: true } : {}),
        href,
        start: starts[0] ?? null,
        end: ends.at(-1) ?? null,
        editable: false,
        overdue: !done && taskRows.some((r) => r.overdue),
        done,
        ...(color ? { color } : {}),
      },
      tasks: taskRows,
    };
  };

  // 大分類ごと（大分類の順はスプレッドシートの順）
  const divisions: { label: string; minOrder: number; blocks: Block[] }[] = [];
  const undated: Block[] = [];
  for (const p of input.projects) {
    const ts = tasksBy.get(p.pjId);
    if (!ts || ts.length === 0) continue;
    const b = block(`p:${p.id}`, p.id, p.name, p.pjId, p.status, p.sublabel, ts, p.color, p.external);
    if (b.project.start === null) {
      undated.push(b);
      continue;
    }
    const label = p.division ?? NO_DIVISION_LABEL;
    const d = divisions.find((x) => x.label === label);
    if (d) {
      d.blocks.push(b);
      d.minOrder = Math.min(d.minOrder, p.sortOrder);
    } else divisions.push({ label, minOrder: p.sortOrder, blocks: [b] });
  }
  divisions.sort((a, b) => a.minOrder - b.minOrder);
  const orphans = tasksBy.get(null);
  if (orphans && orphans.length > 0) {
    const b = block("p:none", 0, NO_PJ_LABEL, null, null, undefined, orphans);
    if (b.project.start === null) undated.push(b);
    else divisions.push({ label: NO_PJ_LABEL, minOrder: Number.MAX_SAFE_INTEGER, blocks: [b] });
  }

  const out: GanttRow[] = [];
  const pushGroup = (key: string, entityId: number, label: string, blocks: Block[]) => {
    const starts = blocks.map((b) => b.project.start).filter((x): x is string => x !== null).sort();
    const ends = blocks.map((b) => b.project.end).filter((x): x is string => x !== null).sort();
    out.push({
      key,
      kind: "group",
      entityId,
      parentKey: null,
      depth: 0,
      label,
      start: starts[0] ?? null,
      end: ends.at(-1) ?? null,
      derived: true,
      editable: false,
      overdue: false,
      done: false,
    });
    for (const b of blocks) {
      out.push({ ...b.project, parentKey: key, depth: 1 });
      out.push(...b.tasks.map((t) => ({ ...t, depth: 2 })));
    }
  };
  divisions.forEach((d, i) => pushGroup(`d:${i}`, i, d.label, d.blocks));
  if (undated.length > 0) pushGroup("undated", 0, UNDATED_LABEL, undated);
  return out;
}
