"use server";
/**
 * プロジェクトの提案のフォーム（Server Actions）。requireActor → 保存処理（app/db/_lib/proposals.ts が assertCan と検証）→ 結果。
 * 「始める」はできたプロジェクトのページへ移る。
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import type { ActionFormResult } from "@/components/ui/ActionForm";
import { approveProposal, createProposal, declineProposal, updateProposal, withdrawProposal } from "./proposals";

async function run(fn: () => Promise<unknown>, message: string): Promise<ActionFormResult> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
  revalidatePath("/db", "layout");
  return { ok: true, message };
}

export async function createProposalAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  return run(() => createProposal(actor, fd), "提案しました。職制長・上長の返事を待ちます");
}

export async function updateProposalAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  return run(() => updateProposal(actor, v.id(fd, "proposalId", "提案"), fd), "直しました");
}

export async function withdrawProposalAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  return run(() => withdrawProposal(actor, v.id(fd, "proposalId", "提案")), "取り下げました");
}

export async function declineProposalAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  return run(() => declineProposal(actor, v.id(fd, "proposalId", "提案"), fd), "見送りました");
}

export async function approveProposalAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  let projectId: number;
  try {
    projectId = await approveProposal(actor, v.id(fd, "proposalId", "提案"), fd);
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
  revalidatePath("/db", "layout");
  redirect(`/p/${projectId}`);
}
