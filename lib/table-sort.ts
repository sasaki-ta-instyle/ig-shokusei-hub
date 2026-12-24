/**
 * 管理画面の表の並び替え（純関数）。表と列の一覧はここが正本。テストは tests/table-sort.test.ts。
 * - 見出しを押すと、その列で昇順 → もう一度で降順（nextSort）
 * - 管理画面の表（ADMIN_SORT_COLUMNS）：並びは表ごとに DB（table_sorts）に覚え、全員で共有する
 * - 職制 DB・会社DB の表（USER_SORT_COLUMNS）：並びは人ごとに覚える（キー `<表>@<メンバー id>`。他の人の見え方は変えない）
 * - GLOBAL_ORDER_TABLES（職制・会社・メンバー）は、その並びで sort_order を振り直す＝表面（サイドバー・選択肢など）もそろう
 */

import { BUSINESS_TYPES } from "./master-labels";

export type SortDir = "asc" | "desc";
export type SortSpec = { column: string; dir: SortDir };
export type SortValue = string | number | boolean | null | undefined;

export const ADMIN_SORT_COLUMNS = {
  periods: ["code", "label", "startDate", "endDate", "isCurrent"],
  shokusei: ["code", "name", "hourlyRate", "sortOrder", "archived"],
  companies: ["name", "businessType", "salesBudget", "sortOrder", "archived"],
  // 業態の列は lib/master-labels.ts の BUSINESS_TYPES（業態を足すと列も増える）
  ratios: ["name", ...BUSINESS_TYPES],
  assignments: ["shokusei", "company", "startMonth", "endMonth"],
  // sortOrder は見出しに出さない（並びを覚えていないときの並び＝表面と同じ順）
  members: ["name", "role", "primaryShokusei", "extraShokusei", "lead", "status", "sortOrder"],
} as const satisfies Record<string, readonly string[]>;

export type AdminTable = keyof typeof ADMIN_SORT_COLUMNS;
export type AdminColumn<T extends AdminTable> = (typeof ADMIN_SORT_COLUMNS)[T][number];

/** 覚えた並びが無いときの並び。 */
export const DEFAULT_SORTS: { [T in AdminTable]: { column: AdminColumn<T>; dir: SortDir } } = {
  periods: { column: "startDate", dir: "asc" },
  shokusei: { column: "sortOrder", dir: "asc" },
  companies: { column: "sortOrder", dir: "asc" },
  ratios: { column: "name", dir: "asc" },
  assignments: { column: "shokusei", dir: "asc" },
  members: { column: "sortOrder", dir: "asc" },
};

/** 並びで sort_order を振り直す表（表面の並びもそろえる）。 */
export const GLOBAL_ORDER_TABLES: ReadonlySet<AdminTable> = new Set<AdminTable>(["shokusei", "companies", "members"]);

export function isAdminTable(x: unknown): x is AdminTable {
  return typeof x === "string" && Object.hasOwn(ADMIN_SORT_COLUMNS, x);
}

export function isAdminColumn<T extends AdminTable>(table: T, x: unknown): x is AdminColumn<T> {
  return typeof x === "string" && (ADMIN_SORT_COLUMNS[table] as readonly string[]).includes(x);
}

/** DB の行（壊れた値は既定に戻す）。 */
export function parseSort<T extends AdminTable>(table: T, row: { columnKey: string; dir: string } | null | undefined): SortSpec {
  if (row && isAdminColumn(table, row.columnKey) && (row.dir === "asc" || row.dir === "desc")) {
    if (GLOBAL_ORDER_TABLES.has(table) && row.columnKey === "sortOrder") return { column: "sortOrder", dir: "asc" };
    return { column: row.columnKey, dir: row.dir };
  }
  return { ...DEFAULT_SORTS[table] };
}

/** 同じ列なら向きを反転、違う列なら昇順から。 */
export function nextSort(current: SortSpec, column: string): SortSpec {
  if (current.column === column) return { column, dir: current.dir === "asc" ? "desc" : "asc" };
  return { column, dir: "asc" };
}

/**
 * 管理画面の表の次の並び。GLOBAL_ORDER_TABLES の「並び順」（sortOrder）は表面の並びそのものなので、
 * 降順にはしない（降順を許すと、管理表だけ逆順・サイドバーは昇順と食い違う）。
 */
export function nextAdminSort(table: AdminTable, current: SortSpec, column: string): SortSpec {
  const next = nextSort(current, column);
  if (GLOBAL_ORDER_TABLES.has(table) && next.column === "sortOrder") return { column: "sortOrder", dir: "asc" };
  return next;
}

const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

/** 2 つの値の比較（空は向きに関係なく最後）。文字は日本語順・数字混じりは数として。 */
export function compareValues(a: SortValue, b: SortValue, dir: SortDir): number {
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  let c: number;
  if (typeof a === "number" && typeof b === "number") c = a - b;
  else if (typeof a === "boolean" && typeof b === "boolean") c = Number(a) - Number(b);
  else c = collator.compare(String(a), String(b));
  return dir === "asc" ? c : -c;
}

/**
 * 行を並べ替えた新しい配列。getters は列 → 値。並びが同じ行は元の順（安定ソート）。
 * 知らない列は並べ替えない（元の順のまま）。
 */
export function sortRows<R>(rows: readonly R[], getters: Record<string, (row: R) => SortValue>, sort: SortSpec): R[] {
  if (!Object.hasOwn(getters, sort.column)) return [...rows];
  const get = getters[sort.column];
  return rows
    .map((row, i) => ({ row, i, v: get(row) }))
    .sort((x, y) => compareValues(x.v, y.v, sort.dir) || x.i - y.i)
    .map((x) => x.row);
}

// ─── 職制 DB の表（人ごとに覚える）──────────────────────────────────

export const USER_SORT_COLUMNS = {
  // sortOrder は見出しに出さない（並びを選んでいないときの並び）
  dbProjects: ["company", "name", "status", "members", "startDate", "endDate", "progress", "kgi", "url", "budget", "used", "consumption", "overtime", "kpi", "sortOrder"],
  // 全体ガント（/gantt）のプロジェクトの並び。職制の中で並べる
  ganttProjects: ["sortOrder", "startDate", "endDate", "company", "name", "status"],
  dbOrders: ["requester", "company", "project", "task", "response", "assignee", "amount", "dueDate", "status", "accepted"],
  // 会社DB（/company/[id]）。列の値は lib/sheets/sort.ts。sortOrder はスプレッドシートの順
  companyProjects: ["pjId", "name", "owner", "shokusei", "open", "overdue", "noDue", "status", "sortOrder"],
  companyTasks: ["taskNo", "pj", "title", "assignee", "priority", "startDate", "dueDate", "status", "sortOrder"],
  // 会社DB のガントのプロジェクトの並び（大分類の中で並べる）
  companyGantt: ["sortOrder", "startDate", "endDate", "pjId", "name", "status"],
} as const satisfies Record<string, readonly string[]>;

export type UserSortTable = keyof typeof USER_SORT_COLUMNS;

export const USER_DEFAULT_SORTS: { [T in UserSortTable]: { column: (typeof USER_SORT_COLUMNS)[T][number]; dir: SortDir } } = {
  dbProjects: { column: "sortOrder", dir: "asc" },
  dbOrders: { column: "dueDate", dir: "asc" },
  ganttProjects: { column: "sortOrder", dir: "asc" },
  companyProjects: { column: "sortOrder", dir: "asc" },
  companyTasks: { column: "sortOrder", dir: "asc" },
  companyGantt: { column: "sortOrder", dir: "asc" },
};

export function isUserSortTable(x: unknown): x is UserSortTable {
  return typeof x === "string" && Object.hasOwn(USER_SORT_COLUMNS, x);
}

export function isUserSortColumn(table: UserSortTable, x: unknown): x is string {
  return typeof x === "string" && (USER_SORT_COLUMNS[table] as readonly string[]).includes(x);
}

export function userSortKey(table: UserSortTable, memberId: number): string {
  return `${table}@${memberId}`;
}

export function parseUserSort(table: UserSortTable, row: { columnKey: string; dir: string } | null | undefined): SortSpec {
  if (row && isUserSortColumn(table, row.columnKey) && (row.dir === "asc" || row.dir === "desc")) {
    return { column: row.columnKey, dir: row.dir };
  }
  return { ...USER_DEFAULT_SORTS[table] };
}
