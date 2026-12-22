/**
 * タレントの閲覧・編集の可否（サーバ専用）。画面もクエリも Server Action も必ずここを通す。
 * 報酬・上長メモの列は、ここで true になったときだけ読む（読んでから隠さない）。
 */
import "server-only";
import { forbidden } from "next/navigation";
import type { Actor, MemberRef } from "@/lib/authz";
import { getAuthMode } from "@/lib/auth-mode";
import { parseR360Scope, r360OpenTo } from "@/lib/r360/audience";
import {
  computeEditLeadNote,
  computeInfraEdit,
  computePersonCostView,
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

export function canViewPersonCost(actor: Actor | null, subject: { memberId: number; primaryShokuseiId: number | null }): boolean {
  return computePersonCostView(actor, subject, getAuthMode());
}

export function canEditLeadNote(actor: Actor | null, about: MemberRef, authorId: number): boolean {
  return computeEditLeadNote(actor, about, authorId, getAuthMode());
}

const r360Scope = () => parseR360Scope({ R360_AUDIENCE: process.env.R360_AUDIENCE, R360_TESTERS: process.env.R360_TESTERS });

/** サイドバーに「360度評価」を出すか（R360_AUDIENCE=admin の間は管理者と R360_TESTERS の人だけ）。 */
export function showR360Nav(actor: Actor | null): boolean {
  return r360OpenTo(actor, r360Scope());
}

export function canViewR360(actor: Actor | null, ref: MemberRef): boolean {
  return computeR360View(actor, ref, getAuthMode(), r360Scope());
}

export function canAnswerR360(actor: Actor | null, raterId: number): boolean {
  return computeR360Answer(actor, raterId, getAuthMode(), r360Scope());
}

export function canAdminR360(actor: Actor | null): boolean {
  return computeR360Admin(actor, getAuthMode());
}

/**
 * 締めたときにタレント指標 review_360 へ書くか。R360_AUDIENCE=all のときだけ。
 * review_360 は本人・上長ラインにも見えるので、運用テスト中（admin。テストの人を足していても）は書かない。
 */
export function r360WritesMetric(): boolean {
  return r360Scope().audience === "all";
}

/** false なら 403。 */
export function assertTalent(ok: boolean): void {
  if (!ok) forbidden();
}
