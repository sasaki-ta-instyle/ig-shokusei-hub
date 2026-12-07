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

export const MEMBER_ROLES = ["admin", "chief", "lead", "member"] as const satisfies readonly MemberRole[];

export const ROLE_LABEL: Record<MemberRole, string> = {
  admin: "管理者",
  chief: "職制長",
  lead: "上長",
  member: "メンバー",
};

export const ROLE_OPTIONS = MEMBER_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }));
