/**
 * 認証モード（env `AUTH_MODE`）。
 * - password : 各メンバーのパスワードでログインする（cookie `igsh_session`）
 * - open     : パスワードなし。「表示する人」を選んで、その人として動く（cookie `igsh_viewas`）。試験公開用
 * 値が無い・知らない値のときは例外を投げる（勝手に open にしない＝fail-closed）。
 * 起動時は instrumentation.ts がこれを呼んでサーバを止める。
 */
export const AUTH_MODES = ["password", "open"] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

export const VIEW_AS_COOKIE = "igsh_viewas";

export function parseAuthMode(raw: string | undefined): AuthMode {
  const v = (raw ?? "").trim();
  if ((AUTH_MODES as readonly string[]).includes(v)) return v as AuthMode;
  throw new Error(
    `AUTH_MODE must be one of ${AUTH_MODES.join(" | ")} (got ${raw === undefined ? "undefined" : JSON.stringify(raw)}). ` +
      `.env.local または本番の /var/www/_shared/apps/app-ig-shokusei-hub.env に設定してください。`,
  );
}

export function getAuthMode(): AuthMode {
  return parseAuthMode(process.env.AUTH_MODE);
}
