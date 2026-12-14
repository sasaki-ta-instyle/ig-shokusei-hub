/**
 * タスク 1 行ごとの「誰が何をできるか」。判定は lib/authz の can() を組み合わせるだけ（新しい規則は足さない）。
 *
 * タスクの中身（タイトル・KPI・判定・金額・依頼・検収・削除）を持つのは依頼元：
 * - プロジェクトのタスク（1 段目）：プロジェクトを編集できる人（project.editContent）
 * - 再依頼（受けたオーダーの一部を別の職制に頼み直したもの）：親のオーダーを回す受け手（親に対する task.workReceived）
 * 受け手（task.workReceived）は進行（担当・期間・状態・見込み時間）を更新し、受けた仕事の一部を再依頼できる。
 */
import { can, type Actor, type ProjectRef } from "@/lib/authz";
import { requesterOf } from "@/lib/pl/orders";

export type TaskForPerms = {
  receiverShokuseiId: number | null;
  assigneeMemberId: number | null;
  status: string;
};

export type TaskPerms = {
  /** 依頼元として中身・金額・依頼・削除を持つ。 */
  own: boolean;
  /** 進行（担当・期間・状態・見込み時間）を更新できる。 */
  work: boolean;
  /** 検収できる。 */
  accept: boolean;
  /** 受けたオーダーの一部を別の職制に再依頼できる（分担する）。 */
  reorder: boolean;
  /** 担当（個人）を決められる。受けたオーダーは受け手の職制長だけ、自職制のタスクは進行を持つ人。 */
  assign: boolean;
};

const receivedBy = (actor: Actor, t: TaskForPerms) =>
  t.receiverShokuseiId !== null &&
  can(actor, "task.workReceived", { receiverShokuseiId: t.receiverShokuseiId, assigneeMemberId: t.assigneeMemberId });

/** 依頼元の職制（再依頼は親の受け手）。 */
export function taskRequester(project: ProjectRef, parent: TaskForPerms | null): number {
  return requesterOf(project.shokuseiId, parent?.receiverShokuseiId ?? null);
}

export function taskPerms(actor: Actor, project: ProjectRef, task: TaskForPerms, parent: TaskForPerms | null): TaskPerms {
  const own = parent ? receivedBy(actor, parent) : can(actor, "project.editContent", project);
  const received = receivedBy(actor, task);
  return {
    own,
    work: own || received,
    accept: task.receiverShokuseiId !== null && can(actor, "task.accept", { requesterShokuseiId: taskRequester(project, parent) }),
    reorder: received && task.status !== "canceled",
    assign:
      task.receiverShokuseiId === null
        ? own || received
        : can(actor, "task.assignReceived", { receiverShokuseiId: task.receiverShokuseiId }),
  };
}
