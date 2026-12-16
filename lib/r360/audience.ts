/**
 * 360度評価を誰に出すか（純関数）。
 * env `R360_AUDIENCE`：
 * - `admin`：管理者（members.is_admin）・オーナー（members.is_owner）と、`R360_TESTERS` に書いたメンバーだけに出す。運用テスト中の既定
 * - `all`  ：全員に出す（権限は lib/authz の r360.* のとおり）
 * 無い・知らない値は `admin`（勝手に全員へ開かない＝fail-closed）。
 * env `R360_TESTERS`：運用テストに加えるメンバーの id（members.id）をカンマ区切りで書く（例 `23,25,27,38`）。
 * 数字でないものは読まない（誰も足さない側に倒す）。`all` のときは使わない。
 * どちらも変えたら PM2 を reload する。
 */
export type R360Audience = "admin" | "all";

export type R360Scope = { audience: R360Audience; testers: ReadonlySet<number> };

export function parseR360Audience(raw: string | undefined): R360Audience {
  return raw?.trim() === "all" ? "all" : "admin";
}

export function parseR360Testers(raw: string | undefined): ReadonlySet<number> {
  const ids = new Set<number>();
  for (const part of (raw ?? "").split(",")) {
    const s = part.trim();
    if (/^[1-9]\d{0,8}$/.test(s)) ids.add(Number(s));
  }
  return ids;
}

export function parseR360Scope(env: { R360_AUDIENCE?: string; R360_TESTERS?: string }): R360Scope {
  return { audience: parseR360Audience(env.R360_AUDIENCE), testers: parseR360Testers(env.R360_TESTERS) };
}

/** その人に 360 を出してよいか（出す範囲の判定だけ。中で何をしてよいかは r360.* が決める）。 */
export function r360OpenTo(actor: { id: number; isAdmin: boolean; isOwner?: boolean } | null, scope: R360Scope): boolean {
  if (actor === null) return false;
  // オーナーは評価面談で結果を見る（答える割り当ては組に入っていなければ無い）
  return scope.audience === "all" || actor.isAdmin || actor.isOwner === true || scope.testers.has(actor.id);
}
