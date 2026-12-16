/**
 * 管理者の「見え方」（cookie `igsh_view`）。クライアントからも読める純関数。
 * 管理者（members.is_admin）は、実務では自分の役割（職制長など）で動き、管理するときだけ管理者に切り替える。
 * ほかの役割の画面を確かめるために、職制長・上長・メンバーとしても見られる。
 * - "admin"                    : 管理者として見る（マスタ編集・全職制）
 * - "chief" / "lead" / "member": その役割として見る。職制・部下は本人のまま、役割だけを差し替える
 * - "owner"                    : オーナー（members.is_owner）として見る。オーナーと同じく役割はメンバー・職制と部下なしで、オーナーの印を付ける（lib/session.ts）
 * - cookie が無い・知らない値  : 自分の実務の役割（members.role）
 * 管理者でない人は cookie があっても常に自分の役割。
 */
import type { MemberRole } from "@/db/schema";
import { MEMBER_ROLES } from "@/lib/master-labels";

export const VIEW_MODE_COOKIE = "igsh_view";
/** 管理者が選べる見え方。 */
export type ViewMode = "admin" | "owner" | MemberRole;
export const VIEW_MODES: readonly ViewMode[] = [...MEMBER_ROLES, "owner", "admin"];

/** 権限の判定に使う役割。 */
export type EffectiveRole = "admin" | MemberRole;

/** 知らない値・無い値は null（自分の役割＝権限を広げない）。 */
export function parseViewMode(raw: string | undefined): ViewMode | null {
  return raw !== undefined && (VIEW_MODES as readonly string[]).includes(raw) ? (raw as ViewMode) : null;
}

export function effectiveRole(isAdmin: boolean, baseRole: MemberRole, mode: ViewMode | null): EffectiveRole {
  if (!isAdmin || mode === null) return baseRole;
  // オーナーの役割はメンバー（見られる範囲はオーナーの印で広げる）
  return mode === "owner" ? "member" : mode;
}
