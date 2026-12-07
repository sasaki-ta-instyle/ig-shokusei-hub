/** マスタの表示名（業態・役割）。値の漏れは Record<…> の型で分かる。クライアントからも読める。 */
import type { BusinessType, MemberRole } from "@/db/schema";

export const BUSINESS_TYPES = ["cosme", "food", "apparel", "invest", "other"] as const satisfies readonly BusinessType[];

export const BUSINESS_TYPE_LABEL: Record<BusinessType, string> = {
  cosme: "化粧品（D2C・EC）",
  food: "飲食",
  apparel: "アパレル・雑貨",
  invest: "投資・不動産",
  other: "その他",
};

export const BUSINESS_TYPE_OPTIONS = BUSINESS_TYPES.map((t) => ({ value: t, label: BUSINESS_TYPE_LABEL[t] }));

export const MEMBER_ROLES = ["chief", "lead", "member"] as const satisfies readonly MemberRole[];

/** 実務の役割。管理者は別（members.is_admin、表示は ADMIN_LABEL）。 */
export const ROLE_LABEL: Record<MemberRole, string> = {
  chief: "職制長",
  lead: "上長",
  member: "メンバー",
};

export const ROLE_OPTIONS = MEMBER_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }));

export const ADMIN_LABEL = "管理者";

/** 一覧などの表示：「職制長・管理者」のように役割と管理者を並べる。 */
export function memberRoleLabel(role: MemberRole, isAdmin: boolean): string {
  return isAdmin ? `${ROLE_LABEL[role]}・${ADMIN_LABEL}` : ROLE_LABEL[role];
}
