"use server";
/**
 * 360度評価の回答の保存（Server Actions。回答画面 AnswerClient から押すたびに呼ぶ）。
 * 入口で requireActor → 割り当てを引いて lib/talent/access の canAnswerR360（評価者本人だけ。AUTH_MODE=open は閉じる）→ 入力検証。
 * 実際の書き込みは lib/r360/data.ts が SQL の条件（評価者本人・未提出・期が回答中）で縛る。
 */
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import { assertTalent, canAnswerR360 } from "@/lib/talent/access";
import { getAssignment, saveAnswer, saveComments, submitAssignment } from "@/lib/r360/data";
import { isQuestionNo } from "@/lib/r360/questions";

export type R360ActionResult = { ok: true } | { ok: false; error: string };

const MAX_FREE_TEXT = 2000;

/** 割り当てを引き、評価者本人でなければ 403。 */
async function guard(assignmentId: unknown) {
  const actor = await requireActor();
  if (typeof assignmentId !== "number" || !Number.isSafeInteger(assignmentId) || assignmentId <= 0) {
    return { actor, assignment: null };
  }
  const assignment = await getAssignment(assignmentId);
  if (assignment) assertTalent(canAnswerR360(actor, assignment.raterId));
  return { actor, assignment };
}

const CLOSED: R360ActionResult = { ok: false, error: "保存できませんでした（提出済みか、期が締め切られています）" };

export async function saveR360Answer(assignmentId: number, questionNo: number, value: number): Promise<R360ActionResult> {
  const { actor, assignment } = await guard(assignmentId);
  if (!assignment) return { ok: false, error: "割り当てが見つかりません" };
  if (!isQuestionNo(questionNo)) return { ok: false, error: "設問番号が正しくありません" };
  if (value !== 0 && value !== 1) return { ok: false, error: "回答は はい か いいえ です" };
  return (await saveAnswer(assignment.id, actor.id, questionNo, value)) ? { ok: true } : CLOSED;
}

export async function saveR360Comments(assignmentId: number, free1: unknown, free2: unknown): Promise<R360ActionResult> {
  const { actor, assignment } = await guard(assignmentId);
  if (!assignment) return { ok: false, error: "割り当てが見つかりません" };
  if (typeof free1 !== "string" || typeof free2 !== "string") return { ok: false, error: "自由記述の形が正しくありません" };
  if (free1.length > MAX_FREE_TEXT || free2.length > MAX_FREE_TEXT) return { ok: false, error: `自由記述は ${MAX_FREE_TEXT} 字までです` };
  return (await saveComments(assignment.id, actor.id, free1, free2)) ? { ok: true } : CLOSED;
}

export async function submitR360(assignmentId: number): Promise<R360ActionResult> {
  const { actor, assignment } = await guard(assignmentId);
  if (!assignment) return { ok: false, error: "割り当てが見つかりません" };
  const r = await submitAssignment(assignment.id, actor.id);
  if (r.ok) {
    revalidatePath("/360");
    return { ok: true };
  }
  return r;
}
