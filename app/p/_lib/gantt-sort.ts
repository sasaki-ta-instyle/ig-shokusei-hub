/** ガントのプロジェクトの並び（全体ガント・職制 DB のガントで共通）。サーバ・クライアントのどちらからも読める。 */
import { PROJECT_STATUSES } from "@/lib/status";
import type { SortValue } from "@/lib/table-sort";
import type { ProjectWithMembers } from "./data";

/** 「並び」の選択肢。column は USER_SORT_COLUMNS の ganttProjects・dbProjects の両方にある列。 */
export const GANTT_SORT_OPTIONS = [
  { column: "sortOrder", label: "既定" },
  { column: "startDate", label: "開始日" },
  { column: "endDate", label: "終了日" },
  { column: "company", label: "会社" },
  { column: "name", label: "名前" },
  { column: "status", label: "ステータス" },
] as const;

type SortableProject = Pick<ProjectWithMembers, "startDate" | "endDate" | "companyId" | "brandId" | "name" | "status">;

/**
 * ガントのプロジェクトの並びの値（components/gantt/GanttSort の選択肢）。会社は表面の並び（管理 → 会社）の順、
 * 同じ会社の中はブランドの並び順。sortOrder（既定）は読み込んだ順のまま。
 */
export function ganttSortGetters<P extends SortableProject>(masters: { companies: { id: number }[]; brands: { id: number }[] }): Record<(typeof GANTT_SORT_OPTIONS)[number]["column"], (p: P) => SortValue> {
  return {
    sortOrder: () => 0,
    startDate: (p) => p.startDate,
    endDate: (p) => p.endDate,
    company: (p) =>
      p.companyId === null
        ? null
        : masters.companies.findIndex((c) => c.id === p.companyId) * 10000 + (masters.brands.findIndex((x) => x.id === p.brandId) + 1),
    name: (p) => p.name,
    status: (p) => (PROJECT_STATUSES as readonly string[]).indexOf(p.status),
  };
}
