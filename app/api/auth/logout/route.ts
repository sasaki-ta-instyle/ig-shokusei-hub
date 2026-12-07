/** POST /api/auth/logout  セッションを消して cookie を捨てる。 */
import { NextResponse } from "next/server";
import { deleteSession, readCookie, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";

export async function POST(req: Request) {
  const sid = readCookie(req, SESSION_COOKIE);
  if (sid) await deleteSession(sid);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return res;
}
