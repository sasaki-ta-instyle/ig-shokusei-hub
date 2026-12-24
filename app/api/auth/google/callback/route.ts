/**
 * GET /api/auth/google/callback  Google からの戻り。
 * - login   ：ID トークンを確かめ（確認済みメール）、メールが一致するメンバーのセッションを作る。
 *             @GOOGLE_ALLOWED_DOMAIN の人は今までどおり。それ以外のメールは、外部の印があり期限内のメンバーに一致したときだけ（lib/external.ts の decideGoogleLogin）。
 *             メンバーに登録されていないメールは通さない（勝手にメンバーを作らない）
 * - calendar：@GOOGLE_ALLOWED_DOMAIN で、ログイン中のメンバーと同じメールの Google アカウントなら、refresh token を暗号化して保存
 */
import crypto from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { todayIso } from "@/lib/dates";
import { decideGoogleLogin } from "@/lib/external";
import { db, schema } from "@/db/client";
import { createSession, readCookie, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { getAuthMode } from "@/lib/auth-mode";
import { CALENDAR_SCOPE, exchangeCode, googleConfig } from "@/lib/google";
import { GoogleLoginError } from "@/lib/google-claims";
import { decodeOAuthCookie, OAUTH_COOKIE, oauthCookieOptions, redirectInApp } from "@/lib/oauth-flow";
import { sealSecret } from "@/lib/secret-box";
import { getActor } from "@/lib/session";

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const saved = decodeOAuthCookie(readCookie(req, OAUTH_COOKIE));
  const finish = (path: string) => {
    const r = redirectInApp(req, path);
    r.cookies.set(OAUTH_COOKIE, "", oauthCookieOptions(0));
    return r;
  };
  const config = googleConfig();
  if (getAuthMode() !== "google" || !config) return finish("/login?error=disabled");
  if (!saved || !sameString(saved.state, url.searchParams.get("state") ?? "")) return finish("/login?error=state");

  const back = saved.purpose === "calendar" ? "/calendar?gcal=" : "/login?error=";
  if (url.searchParams.get("error")) return finish(`${back}cancel`);
  const code = url.searchParams.get("code");
  if (!code) return finish(`${back}invalid`);

  let result;
  try {
    result = await exchangeCode(config, { code, codeVerifier: saved.verifier, nonce: saved.nonce });
  } catch (err) {
    if (err instanceof GoogleLoginError) {
      console.warn(`[google] ${saved.purpose} 拒否: ${err.code}`);
      return finish(`${back}${err.code}`);
    }
    throw err;
  }
  const { identity, inAllowedDomain } = result;
  // カレンダーをつなぐのは今までどおり社内のドメインの人だけ（外部の人は Google カレンダーをつながない）
  if (saved.purpose !== "login" && !inAllowedDomain) {
    console.warn(`[google] ${saved.purpose} 拒否: domain`);
    return finish(`${back}domain`);
  }

  if (saved.purpose === "login") {
    const found = await db
      .select({ id: schema.members.id, isExternal: schema.members.isExternal, externalExpiresOn: schema.members.externalExpiresOn })
      .from(schema.members)
      .where(and(sql`lower(${schema.members.email}) = ${identity.email}`, isNull(schema.members.archivedAt)))
      .limit(2);
    // 0 件＝未登録。2 件以上は DB の一意制約（lower(email)）で起きないはずだが、起きたら誰とも決めずに止める
    const decision = decideGoogleLogin({ inAllowedDomain, candidates: found, today: todayIso() });
    if (!decision.ok) {
      console.warn(`[google] login 拒否: ${decision.code}（メールに一致するメンバー ${found.length} 人）`);
      return finish(`/login?error=${decision.code}`);
    }
    const sid = await createSession(decision.memberId);
    const res = finish(saved.next);
    res.cookies.set(SESSION_COOKIE, sid, sessionCookieOptions());
    return res;
  }

  // calendar
  const actor = await getActor();
  if (!actor) return finish("/login");
  const [me] = await db.select({ email: schema.members.email }).from(schema.members).where(eq(schema.members.id, actor.id));
  if (!me?.email || me.email.trim().toLowerCase() !== identity.email) return finish("/calendar?gcal=mismatch");
  if (!result.grantedScopes.includes(CALENDAR_SCOPE)) return finish("/calendar?gcal=noscope");
  if (!result.refreshToken) return finish("/calendar?gcal=norefresh");
  await db.update(schema.members).set({ googleRefreshToken: sealSecret(result.refreshToken) }).where(eq(schema.members.id, actor.id));
  return finish("/calendar?gcal=connected");
}
