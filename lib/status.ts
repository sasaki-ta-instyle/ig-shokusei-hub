/**
 * プロジェクトのステータス 7 値（Notion と同じ意味・同じ色の意味）の唯一の定義。
 * DB 値は英字キー（db/schema.ts の projectStatusEnum）、表示は日本語。
 * 色は Badge の tone（components/ui/Badge.tsx → globals.css の --color-badge-*）。
 */
// 型だけ参照（クライアント部品から読まれても drizzle を持ち込まない）。
// 値の漏れは下の Record<ProjectStatus, …> が型エラーで知らせる。
import type { Judgement, ProjectStatus, TaskStatus } from "@/db/schema";

export type { Judgement, ProjectStatus, TaskStatus };
export type BadgeTone = "default" | "info" | "success" | "warning" | "error" | "muted" | "inverse";

export const PROJECT_STATUSES = [
  "todo",
  "waiting",
  "progress",
  "ok",
  "caution",
  "danger",
  "archived",
] as const satisfies readonly ProjectStatus[];

export const PROJECT_STATUS: Record<ProjectStatus, { label: string; tone: BadgeTone; order: number }> = {
  todo: { label: "未着手", tone: "default", order: 1 },
  waiting: { label: "待機中", tone: "default", order: 2 },
  progress: { label: "進捗あり", tone: "info", order: 3 },
  ok: { label: "問題なし", tone: "success", order: 4 },
  caution: { label: "要注意", tone: "warning", order: 5 },
  danger: { label: "要対策", tone: "error", order: 6 },
  archived: { label: "アーカイブ", tone: "muted", order: 7 },
};

/** 外部から来た文字列を ProjectStatus に。未知の値は null（fail-closed）。 */
export function parseProjectStatus(v: unknown): ProjectStatus | null {
  return typeof v === "string" && Object.hasOwn(PROJECT_STATUS, v) ? (v as ProjectStatus) : null;
}

export function projectStatusLabel(s: ProjectStatus): string {
  return PROJECT_STATUS[s].label;
}

/** タスクの状態 6 値（DB 値は英字キー、表示は日本語）。段階 2・3 で共通。 */
export const TASK_STATUSES = ["todo", "doing", "review", "done", "returned", "canceled"] as const satisfies readonly TaskStatus[];

export const TASK_STATUS: Record<TaskStatus, { label: string; tone: BadgeTone }> = {
  todo: { label: "未着手", tone: "default" },
  doing: { label: "進行中", tone: "info" },
  review: { label: "確認待ち", tone: "warning" },
  done: { label: "完了", tone: "success" },
  returned: { label: "差し戻し", tone: "error" },
  canceled: { label: "中止", tone: "muted" },
};

/**
 * 終わったタスク（完了・中止）。今週のタスク・ログの候補・遅れの判定から外す。
 * 中止は「やらないことにした」：完了日は付けず、判定もしない。社内外注なら検収できず、約束済みの金額からも外れる。
 */
export const TASK_CLOSED_STATUSES = ["done", "canceled"] as const satisfies readonly TaskStatus[];

export function isTaskClosed(status: TaskStatus): boolean {
  return (TASK_CLOSED_STATUSES as readonly TaskStatus[]).includes(status);
}

/** タスクの判定 3 値（design.md §6-1：期待以上／期待どおり／届かず）。 */
export const JUDGEMENTS = ["above", "meet", "below"] as const satisfies readonly Judgement[];

export const JUDGEMENT_LABEL: Record<Judgement, string> = {
  above: "期待以上",
  meet: "期待どおり",
  below: "届かず",
};
