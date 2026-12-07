"use server";
/**
 * AUTH_MODE=open 専用：「表示する人」を切り替える（cookie igsh_viewas）。
 * password モードでは拒否する。選べるのはアーカイブしていないメンバーだけ。
 */
import { cookies } from "next/headers";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { sessionCookieOptions } from "@/lib/auth";
import { getAuthMode, VIEW_AS_COOKIE } from "@/lib/auth-mode";

export async function setViewAs(memberId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  if (getAuthMode() !== "open") return { ok: false, error: "AUTH_MODE=open のときだけ使えます" };
  if (typeof memberId !== "number" || !Number.isInteger(memberId) || memberId <= 0) {
    return { ok: false, error: "メンバーが正しくありません" };
  }
  const [m] = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(and(eq(schema.members.id, memberId), isNull(schema.members.archivedAt)))
    .limit(1);
  if (!m) return { ok: false, error: "メンバーが見つかりません" };
  const store = await cookies();
  store.set(VIEW_AS_COOKIE, String(m.id), sessionCookieOptions());
  return { ok: true };
}
