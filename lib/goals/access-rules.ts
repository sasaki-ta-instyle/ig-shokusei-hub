/**
 * 目標シートで「何をしてよいか」を 1 か所で決める（純関数。サーバからは lib/goals/access.ts 経由で使う）。
 * 判定そのものは lib/authz の goal.* と talent.viewCompensation。ここではそれに出す範囲（GOAL_AUDIENCE）と AUTH_MODE を重ねる：
 * open（試験公開）は本人確認が無いので全部閉じる（タレントの詳細・360度評価と同じ）。
 */
import { can, type Actor, type MemberRef } from "@/lib/authz";
import type { AuthMode } from "@/lib/auth-mode";
import { goalOpenTo, type GoalAudience } from "./audience";
import type { GoalFieldGroup } from "./sheet";

export type GoalAccess = {
  view: boolean;
  /** 本人が書く項目。 */
  editSelf: boolean;
  /** 上長が書く項目。 */
  editLead: boolean;
  /** 経営評価（上長会）の項目。 */
  editMgmt: boolean;
  /** 円（グレード表の月給・ボーナスの支給額）を出すか。talent.viewCompensation と同じ。 */
  compensation: boolean;
};

export const NO_GOAL_ACCESS: GoalAccess = { view: false, editSelf: false, editLead: false, editMgmt: false, compensation: false };

export function computeGoalAccess(actor: Actor | null, ref: MemberRef, mode: AuthMode, audience: GoalAudience): GoalAccess {
  if (mode === "open" || !goalOpenTo(actor, audience)) return NO_GOAL_ACCESS;
  const view = can(actor, "goal.view", ref);
  if (!view) return NO_GOAL_ACCESS;
  return {
    view,
    editSelf: can(actor, "goal.editSelf", ref),
    editLead: can(actor, "goal.editLead", ref),
    editMgmt: can(actor, "goal.editMgmt", null),
    compensation: can(actor, "talent.viewCompensation", ref),
  };
}

/** 書ける項目の組。空なら保存できない。 */
export function editableGroups(a: GoalAccess): Set<GoalFieldGroup> {
  const s = new Set<GoalFieldGroup>();
  if (a.editSelf) s.add("self");
  if (a.editLead) s.add("lead");
  if (a.editMgmt) s.add("mgmt");
  return s;
}

/** 期を締める・締めを外す（goal.closePeriod ＋ 出す範囲 ＋ AUTH_MODE）。 */
export function computeGoalClosePeriod(actor: Actor | null, mode: AuthMode, audience: GoalAudience): boolean {
  return mode !== "open" && goalOpenTo(actor, audience) && can(actor, "goal.closePeriod", null);
}

/** 一覧の CSV（goal.exportCsv ＋ 出す範囲 ＋ AUTH_MODE）。 */
export function computeGoalExportCsv(actor: Actor | null, mode: AuthMode, audience: GoalAudience): boolean {
  return mode !== "open" && goalOpenTo(actor, audience) && can(actor, "goal.exportCsv", null);
}
