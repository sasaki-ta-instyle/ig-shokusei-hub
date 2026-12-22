/**
 * 代行（プロジェクトのテンプレート）の表示名とフォームの名前。サーバ・クライアントの両方から読む（DB・検証を import しない）。
 * 数え方の正本は db/schema.ts の agencyBasisEnum（Record の型で漏れが分かる）。
 */
import type { AgencyBasis } from "@/db/schema";

export const AGENCY_BASIS_LABEL: Record<AgencyBasis, string> = {
  sales_pct: "会社の売上 × 率",
  salary_share: "給与の負担",
};

/** 新規プロジェクトのフォームで、給与の負担の率を入れる欄の名前（メンバーごと）。 */
export const AGENCY_SHARE_PREFIX = "agencyShare_";
export const agencyShareField = (memberId: number) => `${AGENCY_SHARE_PREFIX}${memberId}`;
