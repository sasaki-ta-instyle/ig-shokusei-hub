/**
 * 360度評価を誰に出すか（純関数）。env `R360_AUDIENCE`：
 * - `admin`：管理者（members.is_admin）だけに出す。運用テスト中の既定
 * - `all`  ：全員に出す（権限は lib/authz の r360.* のとおり）
 * 無い・知らない値は `admin`（勝手に全員へ開かない＝fail-closed）。全員に開くときは env を `all` にして PM2 を reload する。
 */
export type R360Audience = "admin" | "all";

export function parseR360Audience(raw: string | undefined): R360Audience {
  return raw?.trim() === "all" ? "all" : "admin";
}

/** その人に 360 を出してよいか（出す範囲の判定だけ。中で何をしてよいかは r360.* が決める）。 */
export function r360OpenTo(actor: { isAdmin: boolean } | null, audience: R360Audience): boolean {
  return actor !== null && (audience === "all" || actor.isAdmin);
}
