"use server";
/**
 * 管理者の見え方を切り替える（cookie igsh_view。lib/view-mode.ts）。管理者でない人は拒否。
 */
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { sessionCookieOptions } from "@/lib/auth";
import { getActor } from "@/lib/session";
import { VIEW_MODE_COOKIE } from "@/lib/view-mode";

export async function setViewMode(mode: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (mode !== "admin" && mode !== "work") return { ok: false, error: "見え方が正しくありません" };
  const actor = await getActor();
  if (!actor) return { ok: false, error: "ログインしてください" };
  if (!actor.isAdmin) return { ok: false, error: "管理者だけが切り替えられます" };
  const store = await cookies();
  store.set(VIEW_MODE_COOKIE, mode, sessionCookieOptions(60 * 60 * 24 * 365));
  revalidatePath("/", "layout");
  return { ok: true };
}
