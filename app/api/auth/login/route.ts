/**
 * POST /api/auth/login  { memberId: number, password: string }
 * AUTH_MODE=password のときだけ使う。成功で cookie igsh_session（30 日）を発行。
 */
import { NextResponse } from "next/server";
import { authenticateMember, createSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { getAuthMode } from "@/lib/auth-mode";

export async function POST(req: Request) {
  if (getAuthMode() !== "password") {
    return NextResponse.json({ error: "パスワードログインは AUTH_MODE=password のときだけ使えます" }, { status: 400 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const { memberId, password } = (body ?? {}) as { memberId?: unknown; password?: unknown };
  if (typeof memberId !== "number" || !Number.isInteger(memberId) || memberId <= 0 || typeof password !== "string") {
    return NextResponse.json({ error: "memberId と password を指定してください" }, { status: 400 });
  }
  if (!(await authenticateMember(memberId, password))) {
    return NextResponse.json({ error: "名前かパスワードが違います" }, { status: 401 });
  }
  const sid = await createSession(memberId);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, sid, sessionCookieOptions());
  return res;
}
