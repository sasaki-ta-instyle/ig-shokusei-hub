/**
 * 会社DB の画面で数えるもの・絞り込み（純関数）。スプレッドシートの件数の列は使わず、写したタスクからハブで数える。
 */

/** 閉じた状態（完了・停止）。「完了・停止」タブの行は状態の文字にかかわらず閉じたものとして扱う。 */
export const CLOSED_STATUSES: ReadonlySet<string> = new Set(["完了", "停止"]);
/** 期日なしでも数えない状態（今の仕事が落ち着いてから着手するもの）。 */
export const WAITING_TO_START = "着手待ち";

export type TaskLike = {
  pjId: string | null;
  status: string | null;
  dueDate: string | null;
  inArchiveTab: boolean;
  assigneeMemberId: number | null;
  assigneeName: string | null;
};

export function isClosed(t: Pick<TaskLike, "status" | "inArchiveTab">): boolean {
  return t.inArchiveTab || (t.status !== null && CLOSED_STATUSES.has(t.status));
}

/** 期日切れ：期日が今日より前で、閉じていない。 */
export function isOverdue(t: Pick<TaskLike, "status" | "inArchiveTab" | "dueDate">, today: string): boolean {
  return !isClosed(t) && t.dueDate !== null && t.dueDate < today;
}

export type ProjectCounts = { open: number; overdue: number; noDue: number };

/** PJ ID ごとの 未完了 / うち期日切れ / うち期日なし（着手待ちを除く）。 */
export function countByProject(tasks: readonly TaskLike[], today: string): Map<string, ProjectCounts> {
  const out = new Map<string, ProjectCounts>();
  for (const t of tasks) {
    if (t.pjId === null || isClosed(t)) continue;
    const c = out.get(t.pjId) ?? { open: 0, overdue: 0, noDue: 0 };
    c.open += 1;
    if (isOverdue(t, today)) c.overdue += 1;
    if (t.dueDate === null && t.status !== WAITING_TO_START) c.noDue += 1;
    out.set(t.pjId, c);
  }
  return out;
}

/** 絞り込み（URL の値）。status：open（既定。完了・停止を隠す）/ all / 状態の文字。assignee：me / メンバー id / name:文字。pj：PJ ID / none。 */
export type TaskFilter = { status: string; assignee: string | null; pj: string | null };

export const STATUS_OPEN = "open";
export const STATUS_ALL = "all";
export const ASSIGNEE_ME = "me";
export const ASSIGNEE_NAME_PREFIX = "name:";
export const PJ_NONE = "none";

export function parseTaskFilter(sp: { status?: string | null; assignee?: string | null; pj?: string | null }): TaskFilter {
  const status = sp.status?.trim() || STATUS_OPEN;
  return { status, assignee: sp.assignee?.trim() || null, pj: sp.pj?.trim() || null };
}

export function filterTasks<T extends TaskLike>(tasks: readonly T[], f: TaskFilter, actorId: number): T[] {
  return tasks.filter((t) => {
    if (f.status === STATUS_OPEN) {
      if (isClosed(t)) return false;
    } else if (f.status !== STATUS_ALL) {
      if (t.status !== f.status) return false;
    }
    if (f.assignee !== null) {
      if (f.assignee === ASSIGNEE_ME) {
        if (t.assigneeMemberId !== actorId) return false;
      } else if (f.assignee.startsWith(ASSIGNEE_NAME_PREFIX)) {
        if (t.assigneeMemberId !== null || t.assigneeName !== f.assignee.slice(ASSIGNEE_NAME_PREFIX.length)) return false;
      } else if (/^\d+$/.test(f.assignee)) {
        if (t.assigneeMemberId !== Number(f.assignee)) return false;
      } else {
        return false; // 知らない値は何も出さない（黙って全部を出さない）
      }
    }
    if (f.pj !== null) {
      if (f.pj === PJ_NONE ? t.pjId !== null : t.pjId !== f.pj) return false;
    }
    return true;
  });
}

/** 状態の表示の色（Badge の tone）。知らない状態は default。 */
export function taskStatusTone(status: string | null): "default" | "info" | "success" | "warning" | "muted" {
  switch (status) {
    case "完了":
      return "success";
    case "停止":
      return "muted";
    case "進行中":
    case "毎週":
      return "info";
    case "待ち":
      return "warning";
    default:
      return "default";
  }
}
