/**
 * Google ログイン / カレンダー接続の往復で使う一時 cookie（igsh_oauth、10 分）と、戻り先の URL。
 * cookie には state・PKCE の verifier・nonce・目的・戻り先だけを入れる（httpOnly）。
 */
import "server-only";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { cookiePath } from "@/lib/auth";

export const OAUTH_COOKIE = "igsh_oauth";
export type OAuthPurpose = "login" | "calendar";
export type OAuthState = { state: string; verifier: string; nonce: string; purpose: OAuthPurpose; next: string };

/** 自アプリ内のパスだけ許す（オープンリダイレクト防止）。 */
export function safeNext(raw: unknown): string {
  const v = typeof raw === "string" ? raw : "";
  return v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") ? v : "/";
}

export function newOAuthState(purpose: OAuthPurpose, next: string): { cookie: OAuthState; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  return {
    cookie: {
      state: crypto.randomBytes(24).toString("base64url"),
      verifier,
      nonce: crypto.randomBytes(24).toString("base64url"),
      purpose,
      next: safeNext(next),
    },
    challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
  };
}

export function encodeOAuthCookie(s: OAuthState): string {
  return Buffer.from(JSON.stringify(s), "utf8").toString("base64url");
}

export function decodeOAuthCookie(raw: string | null): OAuthState | null {
  if (!raw || raw.length > 2000) return null;
  try {
    const o = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<OAuthState>;
    if (
      typeof o.state !== "string" ||
      typeof o.verifier !== "string" ||
      typeof o.nonce !== "string" ||
      (o.purpose !== "login" && o.purpose !== "calendar")
    ) {
      return null;
    }
    return { state: o.state, verifier: o.verifier, nonce: o.nonce, purpose: o.purpose, next: safeNext(o.next) };
  } catch {
    return null;
  }
}

export function oauthCookieOptions(maxAgeSec: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const, // Google からの戻り（トップレベルの GET）で送られる
    secure: process.env.NODE_ENV === "production",
    path: cookiePath(),
    maxAge: maxAgeSec,
  };
}

/** basePath 付きの絶対 URL へリダイレクト（APP_ORIGIN があればそれを使う。nginx の内側ではホストが localhost になるため）。 */
export function redirectInApp(req: Request, path: string): NextResponse {
  const origin = process.env.APP_ORIGIN?.trim().replace(/\/+$/, "") || new URL(req.url).origin;
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  return NextResponse.redirect(`${origin}${base}${path}`, 303);
}
