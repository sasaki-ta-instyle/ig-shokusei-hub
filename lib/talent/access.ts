/**
 * タレントの閲覧・編集の可否（サーバ専用）。画面もクエリも Server Action も必ずここを通す。
 * 報酬・上長メモの列は、ここで true になったときだけ読む（読んでから隠さない）。
 */
import "server-only";
import { forbidden } from "next/navigation";
import type { Actor, MemberRef } from "@/lib/authz";
import { getAuthMode } from "@/lib/auth-mode";
import { parseR360Audience, r360OpenTo } from "@/lib/r360/audience";
import {
  computeEditLeadNote,
  computeInfraEdit,
  computeR360Admin,
  computeR360Answer,
  computeR360View,
  computeTalentAccess,
  computeTalentEdit,
  type TalentAccess,
} from "./access-rules";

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

const r360Audience = () => parseR360Audience(process.env.R360_AUDIENCE);

/** サイドバーに「360評価」を出すか（R360_AUDIENCE=admin の間は管理者だけ）。 */
export function showR360Nav(actor: Actor | null): boolean {
  return r360OpenTo(actor, r360Audience());
}

export function canViewR360(actor: Actor | null, ref: MemberRef): boolean {
  return computeR360View(actor, ref, getAuthMode(), r360Audience());
}

export function canAnswerR360(actor: Actor | null, raterId: number): boolean {
  return computeR360Answer(actor, raterId, getAuthMode(), r360Audience());
}

export function canAdminR360(actor: Actor | null): boolean {
  return computeR360Admin(actor, getAuthMode());
}

/** 結果を読むときに渡す「見ている人」。回答中の期の途中経過を見てよいのは期を運用する管理者だけ（lib/r360/data の R360Viewer）。 */
export function r360ViewerOf(actor: Actor): { id: number; seesOpenCycle: boolean } {
  return { id: actor.id, seesOpenCycle: canAdminR360(actor) };
}

/**
 * 締めたときにタレント指標 review_360 へ書くか。R360_AUDIENCE=all のときだけ。
 * review_360 は本人・上長ラインにも見えるので、管理者だけに出している間（admin）は書かない。
 */
export function r360WritesMetric(): boolean {
  return r360Audience() === "all";
}

/** false なら 403。 */
export function assertTalent(ok: boolean): void {
  if (!ok) forbidden();
}
