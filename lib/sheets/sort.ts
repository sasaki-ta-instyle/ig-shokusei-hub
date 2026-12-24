/**
 * 会社DB の表・ガントの並べ替えの値（純関数）。列の一覧は lib/table-sort.ts の USER_SORT_COLUMNS
 * （companyProjects / companyTasks / companyGantt）が正本で、ここはその列ごとの値の出し方。
 * 空の値は lib/table-sort の compareValues が向きに関係なく最後に並べる。sortOrder（既定）はスプレッドシートの順のまま。
 */
import type { SortValue } from "@/lib/table-sort";
import type { ProjectCounts } from "./view";

/** 状態の並び（進んでいるもの → 止まっているもの → 終わったもの）。知らない状態はその後ろ。 */
export const SHEET_STATUS_ORDER = ["進行中", "毎週", "待ち", "未着手", "着手待ち", "停止", "完了"] as const;
/** 優先度の並び（高 → 中 → 低）。知らない文字はその後ろ、空は最後。 */
export const SHEET_PRIORITY_ORDER = ["高", "中", "低"] as const;

function orderOf(list: readonly string[], v: string | null): SortValue {
  if (v === null || v === "") return null;
  const i = list.indexOf(v);
  return i === -1 ? list.length : i;
}

export const statusRank = (status: string | null): SortValue => orderOf(SHEET_STATUS_ORDER, status);
export const priorityRank = (priority: string | null): SortValue => orderOf(SHEET_PRIORITY_ORDER, priority);

/** 人の名前：メンバーに一致した人はその名前、一致しない人はシートの文字。 */
export type PersonLabel = (memberId: number | null, raw: string | null) => string | null;

type ProjectRow = { pjId: string; name: string; ownerMemberId: number | null; ownerName: string | null; shokuseiLabel: string | null; status: string | null };

export function companyProjectSortGetters<P extends ProjectRow>(
  counts: ReadonlyMap<string, ProjectCounts>,
  personLabel: PersonLabel,
  /** 職制の並べ方。渡さなければシートの文字で並べる（会社DB の画面は職制ハブの職制の並び順を渡す）。 */
  shokuseiValue?: (p: P) => SortValue,
): Record<"pjId" | "name" | "owner" | "shokusei" | "open" | "overdue" | "noDue" | "status" | "sortOrder", (p: P) => SortValue> {
  const c = (p: P) => counts.get(p.pjId) ?? { open: 0, overdue: 0, noDue: 0 };
  return {
    pjId: (p) => p.pjId,
    name: (p) => p.name,
    owner: (p) => personLabel(p.ownerMemberId, p.ownerName),
    shokusei: shokuseiValue ?? ((p) => p.shokuseiLabel),
    open: (p) => c(p).open,
    overdue: (p) => c(p).overdue,
    noDue: (p) => c(p).noDue,
    status: (p) => statusRank(p.status),
    sortOrder: () => 0,
  };
}

type TaskRow = {
  taskNo: string;
  pjId: string | null;
  title: string;
  assigneeMemberId: number | null;
  assigneeName: string | null;
  priority: string | null;
  startDate: string | null;
  dueDate: string | null;
  status: string | null;
};

export function companyTaskSortGetters<T extends TaskRow>(
  personLabel: PersonLabel,
): Record<"taskNo" | "pj" | "title" | "assignee" | "priority" | "startDate" | "dueDate" | "status" | "sortOrder", (t: T) => SortValue> {
  return {
    taskNo: (t) => t.taskNo,
    pj: (t) => t.pjId,
    title: (t) => t.title,
    assignee: (t) => personLabel(t.assigneeMemberId, t.assigneeName),
    priority: (t) => priorityRank(t.priority),
    startDate: (t) => t.startDate,
    dueDate: (t) => t.dueDate,
    status: (t) => statusRank(t.status),
    sortOrder: () => 0,
  };
}

/**
 * 行を「まとまり」（大分類など）ごとに分け、まとまりの中だけで並べた順をつなぐ。まとまりの順は入力の最初に出てきた順
 * （＝スプレッドシートの順）。全体ガント・職制 DB が「職制の中で並ぶ」のと同じ考え方。
 */
export function groupedInOrder<R, K>(rows: readonly R[], keyOf: (r: R) => K, sortWithin: (rows: R[]) => R[]): { key: K; rows: R[] }[] {
  const groups: { key: K; rows: R[] }[] = [];
  for (const r of rows) {
    const k = keyOf(r);
    const g = groups.find((x) => Object.is(x.key, k));
    if (g) g.rows.push(r);
    else groups.push({ key: k, rows: [r] });
  }
  return groups.map((g) => ({ key: g.key, rows: sortWithin(g.rows) }));
}
