/** マスタの表示名（業態・役割）。値の漏れは Record<…> の型で分かる。クライアントからも読める。 */
import type { BusinessType, EmploymentCategory, MemberRole } from "@/db/schema";

/** 業態の並び（選択肢・比率の表の列・並べ替えの順）。other は区分が決まっていない会社。 */
export const BUSINESS_TYPES = [
  "cosme",
  "food",
  "apparel",
  "consult",
  "media",
  "invest",
  "other",
] as const satisfies readonly BusinessType[];

export const BUSINESS_TYPE_LABEL: Record<BusinessType, string> = {
  cosme: "美容・ウェルネス",
  food: "飲食",
  apparel: "ファッション・ライフスタイル",
  consult: "コンサル・クリエイティブ",
  media: "メディア・教育・エンタメ",
  invest: "投資",
  other: "未分類",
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
/** オーナー（members.is_owner。評価面談で全員の人のページを見る。見るだけ）。 */
export const OWNER_LABEL = "オーナー";
/** 外部の人（members.is_external：外部コンサル・派遣・業務委託）の印。管理画面とプロジェクトのメンバー・担当の横に出す。 */
export const EXTERNAL_LABEL = "外部";
/** 部品を入れられない所（select の option など）で使う、外部の人の名前の文字（「名前（外部）」）。外部でなければ名前のまま。 */
export function nameWithExternal(name: string, external: boolean | undefined): string {
  return external ? `${name}（${EXTERNAL_LABEL}）` : name;
}

/** 一覧などの表示：「職制長・管理者」のように役割と管理者を並べる。 */
export function memberRoleLabel(role: MemberRole, isAdmin: boolean): string {
  return isAdmin ? `${ROLE_LABEL[role]}・${ADMIN_LABEL}` : ROLE_LABEL[role];
}

/** 雇用区分（employment_changes.category）。社員以外＝アルバイト・派遣・業務委託。 */
export const EMPLOYMENT_CATEGORIES = ["employee", "non_employee"] as const satisfies readonly EmploymentCategory[];
export const EMPLOYMENT_CATEGORY_LABEL: Record<EmploymentCategory, string> = {
  employee: "社員",
  non_employee: "社員以外",
};
