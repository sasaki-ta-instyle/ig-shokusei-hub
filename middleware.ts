/**
 * 入口の保護（GET も含めて全ページ・全 API）。
 * - AUTH_MODE=password / google：有効なセッションが無ければ、ページは /login へ、API は 401
 * - AUTH_MODE=open    ：ログインを求めない（「表示する人」は lib/session.ts の getActor が cookie から決める）
 * 例外（常に通す）：/login、/api/auth/login、/api/auth/google/*、/api/health、静的アセットと public/brand/ の印（matcher で除外）、
 *   /api/calendar/feed/<token>（iCal フィード。Google カレンダーがログインなしで取りに来るので、URL の秘密トークンで本人を決める）
 *   /onoff-form/<token>（現場の入社情報フォームとその送信。URL のトークンで受け付けるかを決める。app/onoff-form/actions.ts）
 *   /api/cron/*（定期実行。ヘッダの秘密の値で通す。lib/cron-auth.ts）
 * Server Action は公開ページ（/login・/onoff-form/）からも呼べてしまうので、各 action が自分で requireActor 等を通す（ここに頼らない）。
 * ここは「ログインしているか」だけを見る。何をしてよいかは各ページ・API で lib/authz.ts を通す。
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { readCookie, resolveSession, SESSION_COOKIE } from "@/lib/auth";
import { getAuthMode, requiresSession } from "@/lib/auth-mode";

const PUBLIC_PATHS = new Set(["/login", "/api/auth/login", "/api/auth/google/start", "/api/auth/google/callback", "/api/health"]);
const PUBLIC_PREFIXES = ["/api/calendar/feed/", "/onoff-form/", "/api/cron/"];

/** basePath を外したパス（Next は通常外して渡すが、念のため両方に対応）。 */
function appPath(req: NextRequest): string {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const p = req.nextUrl.pathname;
  if (base && (p === base || p.startsWith(`${base}/`))) return p.slice(base.length) || "/";
  return p;
}

export async function middleware(req: NextRequest) {
  // AUTH_MODE が無い・不正なら例外 → 500（勝手に open にしない）
  if (!requiresSession(getAuthMode())) return NextResponse.next();

  const path = appPath(req);
  if (PUBLIC_PATHS.has(path) || PUBLIC_PREFIXES.some((p) => path.startsWith(p))) return NextResponse.next();

  const memberId = await resolveSession(readCookie(req, SESSION_COOKIE));
  if (memberId !== null) return NextResponse.next();

  if (path === "/api" || path.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = path === "/" ? "" : `?next=${encodeURIComponent(path)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // Next の静的アセット以外すべて。拡張子で除外しない（/api/xxx.csv などを保護から漏らさないため）。
  // public/ に静的ファイルを足すときは、ここに名前を足す。
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|brand/).*)"],
  runtime: "nodejs",
};
