/**
 * 目標シートの可否（サーバ専用）。画面・取得・Server Action は必ずここを通す。
 */
import "server-only";
import type { Actor, MemberRef } from "@/lib/authz";
import { getAuthMode } from "@/lib/auth-mode";
import { computeGoalAccess, type GoalAccess } from "./access-rules";
import { goalOpenTo, parseGoalAudience, showGoalNavFor } from "./audience";

export type { GoalAccess } from "./access-rules";

const audience = () => parseGoalAudience(process.env.GOAL_AUDIENCE);

export function goalAccess(actor: Actor | null, ref: MemberRef): GoalAccess {
  return computeGoalAccess(actor, ref, getAuthMode(), audience());
}

/** /goals を開いてよいか（出す範囲だけ）。 */
export function goalPageOpen(actor: Actor | null): boolean {
  return goalOpenTo(actor, audience());
}

/** サイドバーに「目標シート」を出すか（オーナーには出さない）。 */
export function showGoalNav(actor: Actor | null): boolean {
  return showGoalNavFor(actor, audience());
}
