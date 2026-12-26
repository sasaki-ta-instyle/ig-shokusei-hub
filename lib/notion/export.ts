/**
 * 職制ハブ → Notion の写しの中身（純関数）。どの行を写し、どの列に何を入れ、何を作る・直す・消すかを決める。
 *
 * 写すのは、Notion に写すと決めた職制（shokusei.notion_sync）の、アーカイブしていない公開プロジェクト（非公開は出さない）と、そのタスク。
 * Notion の DB は職制ごとに分ける（「<職制名>｜プロジェクト」「<職制名>｜タスク」）。
 * 円（予算・人件費・オーダー金額）・工数・ログの中身・評価は出さない（ログはハブでも見られる人が限られるため）。
 * Notion は見るだけの写しで、Notion で直しても次の写しで戻る。
 */
import { createHash } from "node:crypto";
import type { ProjectStatus, TaskStatus } from "@/db/schema";
import { PROJECT_STATUS, TASK_STATUS } from "@/lib/status";
import type { NotionProps, NotionSchema } from "./types";

export const projectDbTitle = (shokuseiName: string) => `${shokuseiName}｜プロジェクト`;
export const taskDbTitle = (shokuseiName: string) => `${shokuseiName}｜タスク`;
export const DB_DESCRIPTION = "職制ハブの写しです（見るだけ）。ここで直しても次の写しで職制ハブの内容に戻ります。直すときは職制ハブで。";

export const PROJECT_SCHEMA = {
  プロジェクト: "title",
  職制: "select",
  会社: "select",
  ブランド: "select",
  ステータス: "select",
  主: "select",
  メンバー: "multi",
  期間: "date",
  KGI: "text",
  進捗メモ: "text",
  タスク数: "number",
  完了タスク: "number",
  期限切れタスク: "number",
  次の期日: "date",
  最終更新: "date",
  職制ハブ: "url",
  ハブID: "number",
} as const satisfies NotionSchema;

/** タスクの列。プロジェクトの列（relation）は DB を作ってから足す（taskSchema）。 */
const TASK_BASE_SCHEMA = {
  タスク: "title",
  職制: "select",
  親タスク: "text",
  担当: "select",
  ステータス: "select",
  期間: "date",
  完了日: "date",
  受け手の職制: "select",
  最終更新: "date",
  職制ハブ: "url",
  ハブID: "number",
} as const satisfies NotionSchema;

export function taskSchema(projectDatabaseId: string): NotionSchema {
  return { ...TASK_BASE_SCHEMA, プロジェクト: { relation: projectDatabaseId } };
}

export type ProjectExportIn = {
  id: number;
  name: string;
  shokusei: string;
  company: string | null;
  brand: string | null;
  status: ProjectStatus;
  owner: string | null;
  members: readonly string[];
  startDate: string | null;
  endDate: string | null;
  kgi: string | null;
  progressNote: string | null;
  taskTotal: number;
  taskDone: number;
  taskOverdue: number;
  nextDue: string | null;
  updatedOn: string;
  url: string;
};

export type TaskExportIn = {
  id: number;
  projectId: number;
  title: string;
  shokusei: string;
  parentTitle: string | null;
  assignee: string | null;
  status: TaskStatus;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  receiverShokusei: string | null;
  updatedOn: string;
  url: string;
};

/** 期間（開始〜終了）。片方だけならその日。 */
function range(start: string | null, end: string | null) {
  if (start && end) return start <= end ? { start, end } : { start: end, end: start };
  const one = start ?? end;
  return { start: one, end: null };
}

export function projectProps(p: ProjectExportIn): NotionProps {
  const r = range(p.startDate, p.endDate);
  return {
    プロジェクト: { type: "title", text: p.name },
    職制: { type: "select", name: p.shokusei },
    会社: { type: "select", name: p.company },
    ブランド: { type: "select", name: p.brand },
    ステータス: { type: "select", name: PROJECT_STATUS[p.status].label },
    主: { type: "select", name: p.owner },
    メンバー: { type: "multi", names: [...p.members].sort() },
    期間: { type: "date", start: r.start, end: r.end },
    KGI: { type: "text", text: p.kgi ?? "" },
    進捗メモ: { type: "text", text: p.progressNote ?? "" },
    タスク数: { type: "number", value: p.taskTotal },
    完了タスク: { type: "number", value: p.taskDone },
    期限切れタスク: { type: "number", value: p.taskOverdue },
    次の期日: { type: "date", start: p.nextDue },
    最終更新: { type: "date", start: p.updatedOn },
    職制ハブ: { type: "url", url: p.url },
    ハブID: { type: "number", value: p.id },
  };
}

export function taskProps(t: TaskExportIn, projectPageId: string | null): NotionProps {
  const r = range(t.startDate, t.dueDate);
  return {
    タスク: { type: "title", text: t.title },
    プロジェクト: { type: "relation", pageIds: projectPageId ? [projectPageId] : [] },
    職制: { type: "select", name: t.shokusei },
    親タスク: { type: "text", text: t.parentTitle ?? "" },
    担当: { type: "select", name: t.assignee },
    ステータス: { type: "select", name: TASK_STATUS[t.status].label },
    期間: { type: "date", start: r.start, end: r.end },
    完了日: { type: "date", start: t.completedAt },
    受け手の職制: { type: "select", name: t.receiverShokusei },
    最終更新: { type: "date", start: t.updatedOn },
    職制ハブ: { type: "url", url: t.url },
    ハブID: { type: "number", value: t.id },
  };
}

/** 中身の指紋（同じなら書かない）。 */
export function propsHash(props: NotionProps): string {
  return createHash("sha1").update(JSON.stringify(props)).digest("hex");
}

export type SyncPlan = {
  create: { localId: number; props: NotionProps; hash: string }[];
  update: { localId: number; pageId: string; props: NotionProps; hash: string }[];
  archive: { localId: number; pageId: string }[];
  unchanged: number;
};

/** 写したい行と、写してある行から、作る・直す・消すを決める。 */
export function planSync(
  desired: readonly { localId: number; props: NotionProps }[],
  existing: readonly { localId: number; pageId: string; hash: string }[],
): SyncPlan {
  const byId = new Map(existing.map((e) => [e.localId, e]));
  const plan: SyncPlan = { create: [], update: [], archive: [], unchanged: 0 };
  const wanted = new Set<number>();
  for (const d of desired) {
    wanted.add(d.localId);
    const hash = propsHash(d.props);
    const e = byId.get(d.localId);
    if (!e) plan.create.push({ localId: d.localId, props: d.props, hash });
    else if (e.hash !== hash) plan.update.push({ localId: d.localId, pageId: e.pageId, props: d.props, hash });
    else plan.unchanged++;
  }
  for (const e of existing) if (!wanted.has(e.localId)) plan.archive.push({ localId: e.localId, pageId: e.pageId });
  return plan;
}
