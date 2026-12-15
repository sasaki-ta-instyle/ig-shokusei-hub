/**
 * タレントの閲覧・編集の可否（サーバ専用）。画面もクエリも Server Action も必ずここを通す。
 * 報酬・上長メモの列は、ここで true になったときだけ読む（読んでから隠さない）。
 */
import "server-only";
import { forbidden } from "next/navigation";
import type { Actor, MemberRef } from "@/lib/authz";
import { getAuthMode } from "@/lib/auth-mode";
import { computeEditLeadNote, computeInfraEdit, computeTalentAccess, computeTalentEdit, type TalentAccess } from "./access-rules";

export type { TalentAccess } from "./access-rules";

export function talentAccess(actor: Actor | null, ref: MemberRef): TalentAccess {
  return computeTalentAccess(actor, ref, getAuthMode());
}

export function canEditTalent(actor: Actor | null): boolean {
  return computeTalentEdit(actor, getAuthMode());
}

export function canEditInfra(actor: Actor | null, memberId: number): boolean {
  return computeInfraEdit(actor, memberId, getAuthMode());
}

export function canEditLeadNote(actor: Actor | null, about: MemberRef, authorId: number): boolean {
  return computeEditLeadNote(actor, about, authorId, getAuthMode());
}

/** false なら 403。 */
export function assertTalent(ok: boolean): void {
  if (!ok) forbidden();
}
