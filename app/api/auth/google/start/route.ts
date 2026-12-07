/**
 * GET /api/auth/google/start?purpose=login|calendar&next=/path
 * Google の同意画面へ送る。purpose=login は AUTH_MODE=google のときだけ、
 * purpose=calendar（Google カレンダーの読み取りをつなぐ）はログイン中のメンバーだけ。
 */
import { getAuthMode } from "@/lib/auth-mode";
import { buildAuthUrl, googleConfig } from "@/lib/google";
import { encodeOAuthCookie, newOAuthState, OAUTH_COOKIE, oauthCookieOptions, redirectInApp } from "@/lib/oauth-flow";
import { getActor } from "@/lib/session";
import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const purpose = url.searchParams.get("purpose") === "calendar" ? "calendar" : "login";
  const config = googleConfig();
  if (getAuthMode() !== "google" || !config) return redirectInApp(req, "/login?error=disabled");

  let loginHint: string | null = null;
  if (purpose === "calendar") {
    const actor = await getActor();
    if (!actor) return redirectInApp(req, "/login");
    const [m] = await db.select({ email: schema.members.email }).from(schema.members).where(eq(schema.members.id, actor.id));
    loginHint = m?.email ?? null;
  }
  const { cookie, challenge } = newOAuthState(purpose, url.searchParams.get("next") ?? (purpose === "calendar" ? "/calendar" : "/"));
  const res = NextResponse.redirect(
    buildAuthUrl(config, { state: cookie.state, nonce: cookie.nonce, codeChallenge: challenge, withCalendar: purpose === "calendar", loginHint }),
    303,
  );
  res.cookies.set(OAUTH_COOKIE, encodeOAuthCookie(cookie), oauthCookieOptions(600));
  return res;
}
