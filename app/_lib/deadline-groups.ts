/**
 * ホームのタスクを締め切りで分ける（純関数。日付の比較だけで、時間・金額は数えない）。
 * 遅れ（今日より前）/ 今日 / 今週（日曜まで）/ 来週 / それ以降 / 締め切りなし。週は月曜始まり。
 */
import { addDays, mondayOf } from "@/lib/dates";

export const DEADLINE_GROUPS = ["overdue", "today", "thisWeek", "nextWeek", "later", "none"] as const;
export type DeadlineGroup = (typeof DEADLINE_GROUPS)[number];

export const DEADLINE_GROUP_LABEL: Record<DeadlineGroup, string> = {
  overdue: "遅れ",
  today: "今日",
  thisWeek: "今週",
  nextWeek: "来週",
  later: "それ以降",
  none: "締め切りなし",
};

export function deadlineGroupOf(dueDate: string | null, today: string): DeadlineGroup {
  if (dueDate === null) return "none";
  const sunday = addDays(mondayOf(today), 6);
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "today";
  if (dueDate <= sunday) return "thisWeek";
  if (dueDate <= addDays(sunday, 7)) return "nextWeek";
  return "later";
}

/** グループの順に並べ、中は締め切り → id の順。空のグループは返さない。 */
export function groupByDeadline<T extends { id: number; dueDate: string | null }>(
  items: readonly T[],
  today: string,
): { group: DeadlineGroup; items: T[] }[] {
  const by = new Map<DeadlineGroup, T[]>(DEADLINE_GROUPS.map((g) => [g, []]));
  for (const t of items) by.get(deadlineGroupOf(t.dueDate, today))!.push(t);
  return DEADLINE_GROUPS.map((group) => ({
    group,
    items: by.get(group)!.sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || a.id - b.id),
  })).filter((g) => g.items.length > 0);
}
