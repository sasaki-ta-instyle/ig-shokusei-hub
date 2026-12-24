/**
 * Google との通信（OAuth 2.0 / OpenID Connect と Calendar API）。Google を直接さわるのはこのファイルだけ。
 *
 * env（AUTH_MODE=google のとき必須。無い項目があれば起動時に止める＝instrumentation-node.ts）
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET  Google Cloud の OAuth クライアント（ウェブ アプリケーション）
 *   GOOGLE_ALLOWED_DOMAIN                    ログインを許す Workspace のドメイン（instyle.group）
 *   APP_ORIGIN                               公開 URL のオリジン（https://app.instyle.group）。リダイレクト URI に使う
 *   TOKEN_ENC_KEY                            refresh token の暗号鍵（lib/secret-box.ts）
 * リダイレクト URI = APP_ORIGIN + basePath + /api/auth/google/callback（Google Cloud 側にも同じ値を登録する）
 */
import "server-only";
import { missingGoogleEnv } from "./auth-mode";
import { decodeJwtPayload, GoogleLoginError, inspectGoogleClaims, type GoogleIdentity } from "./google-claims";

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const LOGIN_SCOPES = ["openid", "email", "profile"];

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  allowedDomain: string;
  redirectUri: string;
};


/** 設定が揃っていなければ null。 */
export function googleConfig(): GoogleConfig | null {
  if (missingGoogleEnv().length > 0) return null;
  const origin = process.env.APP_ORIGIN!.trim().replace(/\/+$/, "");
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  return {
    clientId: process.env.GOOGLE_CLIENT_ID!.trim(),
    clientSecret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
    allowedDomain: process.env.GOOGLE_ALLOWED_DOMAIN!.trim().toLowerCase(),
    redirectUri: `${origin}${base}/api/auth/google/callback`,
  };
}

export function requireGoogleConfig(): GoogleConfig {
  const c = googleConfig();
  if (!c) throw new Error(`Google 連携の設定が足りません: ${missingGoogleEnv().join(", ")}`);
  return c;
}

export function buildAuthUrl(
  c: GoogleConfig,
  p: { state: string; nonce: string; codeChallenge: string; withCalendar: boolean; loginHint?: string | null },
): string {
  const q = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    response_type: "code",
    scope: [...LOGIN_SCOPES, ...(p.withCalendar ? [CALENDAR_SCOPE] : [])].join(" "),
    state: p.state,
    nonce: p.nonce,
    code_challenge: p.codeChallenge,
    code_challenge_method: "S256",
    hd: c.allowedDomain, // アカウント選択を Workspace のものに絞る（確かめるのは callback の ID トークン）
    include_granted_scopes: "true",
  });
  if (p.withCalendar) {
    // refresh token を必ずもらうため、カレンダー接続のときだけ同意画面を出す
    q.set("access_type", "offline");
    q.set("prompt", "consent");
  } else {
    q.set("prompt", "select_account");
  }
  if (p.loginHint) q.set("login_hint", p.loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
}

type TokenResponse = {
  access_token?: string;
  id_token?: string;
  refresh_token?: string;
  scope?: string;
  expires_in?: number;
  error?: string;
};

async function postToken(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok) return { error: json.error ?? `http_${res.status}` };
  return json;
}

export type ExchangeResult = {
  identity: GoogleIdentity;
  /** hd とメールのドメインがどちらも GOOGLE_ALLOWED_DOMAIN か。false でも投げない（外部の人を通すかは呼ぶ側が lib/external.ts で決める）。 */
  inAllowedDomain: boolean;
  refreshToken: string | null;
  grantedScopes: string[];
};

/** 認可コードをトークンに替え、ID トークンを確かめる（ドメインは inAllowedDomain で返す）。 */
export async function exchangeCode(
  c: GoogleConfig,
  p: { code: string; codeVerifier: string; nonce: string },
): Promise<ExchangeResult> {
  const t = await postToken({
    code: p.code,
    client_id: c.clientId,
    client_secret: c.clientSecret,
    redirect_uri: c.redirectUri,
    grant_type: "authorization_code",
    code_verifier: p.codeVerifier,
  });
  if (t.error || !t.id_token) throw new GoogleLoginError("invalid", `トークンの取得に失敗しました（${t.error ?? "id_token なし"}）`);
  const { identity, inAllowedDomain } = inspectGoogleClaims(decodeJwtPayload(t.id_token), {
    clientId: c.clientId,
    nonce: p.nonce,
    allowedDomain: c.allowedDomain,
    nowSec: Math.floor(Date.now() / 1000),
  });
  return { identity, inAllowedDomain, refreshToken: t.refresh_token ?? null, grantedScopes: (t.scope ?? "").split(" ").filter(Boolean) };
}

export class GoogleCalendarError extends Error {
  constructor(
    public readonly code: "revoked" | "api",
    message: string,
  ) {
    super(message);
    this.name = "GoogleCalendarError";
  }
}

async function accessTokenFrom(c: GoogleConfig, refreshToken: string): Promise<string> {
  const t = await postToken({
    client_id: c.clientId,
    client_secret: c.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  if (t.error === "invalid_grant") throw new GoogleCalendarError("revoked", "Google カレンダーの接続が切れています。つなぎ直してください");
  if (t.error || !t.access_token) throw new GoogleCalendarError("api", `Google のトークン更新に失敗しました（${t.error ?? "no token"}）`);
  return t.access_token;
}

export type GoogleEvent = {
  id: string;
  title: string;
  /** 'YYYY-MM-DD'（JST）。 */
  date: string;
  /** 'HH:MM'（JST）。終日は null。 */
  time: string | null;
  url: string | null;
};

function jst(iso: string): { date: string; time: string } {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
}

/** 主カレンダーの予定（期間内。繰り返しは展開済み）。from/to は 'YYYY-MM-DD'（JST、to を含む）。 */
export async function listPrimaryEvents(c: GoogleConfig, refreshToken: string, range: { from: string; to: string }): Promise<GoogleEvent[]> {
  const token = await accessTokenFrom(c, refreshToken);
  const out: GoogleEvent[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({
      timeMin: `${range.from}T00:00:00+09:00`,
      timeMax: `${range.to}T23:59:59+09:00`,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "250",
      timeZone: "Asia/Tokyo",
    });
    if (pageToken) q.set("pageToken", pageToken);
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q.toString()}`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (res.status === 401) throw new GoogleCalendarError("revoked", "Google カレンダーの接続が切れています。つなぎ直してください");
    if (!res.ok) throw new GoogleCalendarError("api", `Google カレンダーを読めませんでした（HTTP ${res.status}）`);
    const json = (await res.json()) as {
      items?: {
        id?: string;
        status?: string;
        summary?: string;
        htmlLink?: string;
        start?: { date?: string; dateTime?: string };
      }[];
      nextPageToken?: string;
    };
    for (const e of json.items ?? []) {
      if (!e.id || e.status === "cancelled") continue;
      const start = e.start?.dateTime ? jst(e.start.dateTime) : e.start?.date ? { date: e.start.date, time: null } : null;
      if (!start) continue;
      out.push({ id: e.id, title: e.summary?.trim() || "（タイトルなし）", date: start.date, time: start.time, url: e.htmlLink ?? null });
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return out;
}
