/**
 * 管理者の「見え方」（cookie `igsh_view`）。クライアントからも読める純関数。
 * 管理者（members.is_admin）は、実務では自分の役割（職制長など）で動き、管理するときだけ管理者に切り替える。
 * - "work"  : 役割で見る（既定。権限は役割どおり＝見なくていいものは出ない）
 * - "admin" : 管理者として見る（マスタ編集・全職制）
 * 管理者でない人は cookie があっても常に役割どおり。
 */
import type { MemberRole } from "@/db/schema";

export const VIEW_MODE_COOKIE = "igsh_view";
export type ViewMode = "admin" | "work";

/** 権限の判定に使う役割。管理者が管理者として見ているときだけ "admin"。 */
export type EffectiveRole = "admin" | MemberRole;

/** 知らない値・無い値は "work"（権限の小さい方に倒す）。 */
export function parseViewMode(raw: string | undefined): ViewMode {
  return raw === "admin" ? "admin" : "work";
}

export function effectiveRole(isAdmin: boolean, baseRole: MemberRole, mode: ViewMode): EffectiveRole {
  return isAdmin && mode === "admin" ? "admin" : baseRole;
}
