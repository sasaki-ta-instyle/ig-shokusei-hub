/**
 * 認証モード（env `AUTH_MODE`）。
 * - password : 各メンバーのパスワードでログインする（cookie `igsh_session`）
 * - google   : Google アカウント（GOOGLE_ALLOWED_DOMAIN の Workspace だけ）でログイン。メールが一致するメンバーとして動く（cookie `igsh_session`）
 * - open     : パスワードなし。「表示する人」を選んで、その人として動く（cookie `igsh_viewas`）。試験公開用
 * 値が無い・知らない値のときは例外を投げる（勝手に open にしない＝fail-closed）。
 * 起動時は instrumentation.ts がこれを呼んでサーバを止める。
 */
export const AUTH_MODES = ["password", "google", "open"] as const;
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

/** ログイン（セッション）が要るモードか。password と google は同じ igsh_session を使う。 */
export function requiresSession(mode: AuthMode): boolean {
  return mode !== "open";
}

/** AUTH_MODE=google のとき必須の env（lib/google.ts と起動時チェックが使う）。 */
export const GOOGLE_REQUIRED_ENV = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ALLOWED_DOMAIN", "APP_ORIGIN", "TOKEN_ENC_KEY"] as const;

/** 足りない env の名前（値は出さない）。 */
export function missingGoogleEnv(env: Record<string, string | undefined> = process.env): string[] {
  return GOOGLE_REQUIRED_ENV.filter((k) => !env[k]?.trim());
}
