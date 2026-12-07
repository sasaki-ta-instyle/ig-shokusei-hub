/** カレンダーの予定（サーバ専用）。見られるプロジェクトのタスク締め切り・議事録・プロジェクト終了日。 */
import "server-only";
import type { Actor } from "@/lib/authz";
import { addDays, mondayOf } from "@/lib/dates";
import { loadMeetings, loadTasks, loadVisibleProjects, type ProjectFilter } from "./data";

export type CalendarEvent = {
  key: string;
  date: string;
  kind: "task" | "overdue" | "done" | "meeting" | "project" | "google";
  label: string;
  title: string;
  href: string;
  /** true = アプリの外（Google カレンダー）へのリンク。新しいタブで開く。 */
  external?: boolean;
};

function jstDate(d: Date): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

export async function loadCalendarEvents(
  actor: Actor,
  filter: ProjectFilter,
  range: { from: string; to: string },
  today: string,
): Promise<CalendarEvent[]> {
  const projects = await loadVisibleProjects(actor, filter);
  const ids = projects.map((p) => p.id);
  const [tasks, meetings] = await Promise.all([loadTasks(ids), loadMeetings(ids)]);
  const nameOf = new Map(projects.map((p) => [p.id, p.name]));
  const inRange = (d: string | null): d is string => d !== null && d >= range.from && d <= range.to;
  const out: CalendarEvent[] = [];
  for (const p of projects) {
    if (inRange(p.endDate)) {
      out.push({ key: `p${p.id}`, date: p.endDate, kind: "project", label: `終了 ${p.name}`, title: `プロジェクト終了：${p.name}`, href: `/p/${p.id}` });
    }
  }
  for (const m of meetings) {
    const date = jstDate(m.heldAt);
    if (m.projectId !== null && inRange(date)) {
      out.push({
        key: `m${m.id}`,
        date,
        kind: "meeting",
        label: m.title,
        title: `議事録：${m.title}（${nameOf.get(m.projectId) ?? ""}）`,
        href: `/p/${m.projectId}/m/${m.id}`,
      });
    }
  }
  for (const t of tasks) {
    if (!inRange(t.dueDate)) continue;
    if (t.status === "canceled") continue; // 中止したタスクの締め切りは出さない
    const kind = t.status === "done" ? "done" : t.dueDate < today ? "overdue" : "task";
    out.push({
      key: `t${t.id}`,
      date: t.dueDate,
      kind,
      label: t.title,
      title: `タスク締め切り：${t.title}（${nameOf.get(t.projectId) ?? ""}）`,
      href: `/p/${t.projectId}`,
    });
  }
  return sortCalendarEvents(out);
}

const ORDER: Record<CalendarEvent["kind"], number> = { google: 0, project: 1, meeting: 2, overdue: 3, task: 4, done: 5 };

/** 日付順、同じ日は 種類 → 時刻（label 先頭）の順。 */
export function sortCalendarEvents(out: CalendarEvent[]): CalendarEvent[] {
  return out.sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : ORDER[a.kind] - ORDER[b.kind] || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0),
  );
}

/** ?month=YYYY-MM（不正なら今月）。 */
export function parseMonth(raw: string | null, today: string): string {
  if (raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return raw;
  return today.slice(0, 7);
}

/** 月表示に出る範囲（月曜始まりで前後の週を含む）。 */
export function calendarRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { from: mondayOf(first), to: addDays(mondayOf(last), 6) };
}
