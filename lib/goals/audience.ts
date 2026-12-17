/**
 * 目標シートを誰に出すか（純関数）。考え方は 360度評価の R360_AUDIENCE（lib/r360/audience.ts）と同じ。
 * env `GOAL_AUDIENCE`：
 * - `admin`：管理者（members.is_admin）とオーナー（members.is_owner）だけに出す。運用テスト中の既定
 * - `all`  ：全員に出す（誰のシートを見られ・書けるかは lib/authz の goal.*）
 * 無い・知らない値は `admin`（勝手に全員へ開かない＝fail-closed）。変えたら PM2 を reload する。
 */
export type GoalAudience = "admin" | "all";

export function parseGoalAudience(raw: string | undefined): GoalAudience {
  return raw?.trim() === "all" ? "all" : "admin";
}

/** その人に目標シートを出してよいか（出す範囲だけ。中で何をしてよいかは goal.* が決める）。 */
export function goalOpenTo(actor: { isAdmin: boolean; isOwner?: boolean } | null, audience: GoalAudience): boolean {
  if (actor === null) return false;
  // オーナーは評価面談でシートを見る（人のページから。サイドバーには出さない）
  return audience === "all" || actor.isAdmin || actor.isOwner === true;
}

/** サイドバーに「目標シート」を出すか。オーナーのサイドバーは PL とメンバーだけなので出さない。 */
export function showGoalNavFor(actor: { isAdmin: boolean; isOwner?: boolean } | null, audience: GoalAudience): boolean {
  return actor !== null && actor.isOwner !== true && goalOpenTo(actor, audience);
}
