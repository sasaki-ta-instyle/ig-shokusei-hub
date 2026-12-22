/**
 * 代行（プロジェクトのテンプレート）の入力を読む（純関数。DB を知らない。テストは tests/agency.test.ts）。
 * 未知・不正な値は ValidationError（fail-closed）。保存・権限は app/p/_lib/agency.ts。
 */
import { agencyBasisEnum, type AgencyBasis } from "@/db/schema";
import * as v from "@/lib/validate";
import { AGENCY_SHARE_PREFIX } from "@/lib/agency-labels";

export { AGENCY_BASIS_LABEL } from "@/lib/agency-labels";

export const AGENCY_BASES: readonly AgencyBasis[] = agencyBasisEnum.enumValues;

/** 作るときのテンプレート。rates は sales_pct なら memberId = null の 1 行、salary_share ならメンバーごと。 */
export type AgencyTemplate = {
  basis: AgencyBasis;
  effectiveOn: string;
  startDate: string | null;
  endDate: string | null;
  rates: { memberId: number | null; ratePct: string }[];
};

/** 率（%）。0〜100、小数 2 桁まで。numeric にそのまま入れる文字列。 */
export function ratePct(src: FormData | Record<string, unknown>, name: string, label: string, opts: { allowZero: boolean }): string {
  const s = v.decimal(src, name, label, { min: 0, max: 100, scale: 2 });
  if (!opts.allowZero && Number(s) === 0) throw new v.ValidationError(`${label}は 0 より大きくしてください（やめるときは率の履歴に 0 % の行を足します）`);
  return s;
}

const SHARE_PREFIX = AGENCY_SHARE_PREFIX;

/**
 * 新規プロジェクトのフォームから代行のテンプレートを読む。テンプレートを選んでいなければ null。
 * - sales_pct：agencyRatePct（%）
 * - salary_share：agencyShare_<メンバー id>（%。空の人は入れない）。1 人以上
 * - 適用日 agencyEffectiveOn（率の最初の行の日）・プロジェクトの開始日 agencyStartDate / 終了日 agencyEndDate（任意）
 */
export function parseAgencyTemplate(fd: FormData): AgencyTemplate | null {
  const template = fd.get("template");
  if (template === null || template === "") return null;
  if (template !== "agency") throw new v.ValidationError("テンプレートの値が正しくありません");
  const basis = v.oneOf(fd, "agencyBasis", "代行の数え方", AGENCY_BASES);
  const effectiveOn = v.isoDate(fd, "agencyEffectiveOn", "率の適用日");
  const startRaw = fd.get("agencyStartDate");
  const endRaw = fd.get("agencyEndDate");
  const startDate = startRaw === null || startRaw === "" ? null : v.isoDate(fd, "agencyStartDate", "開始日");
  const endDate = endRaw === null || endRaw === "" ? null : v.isoDate(fd, "agencyEndDate", "終了日");
  if (startDate && endDate && startDate > endDate) throw new v.ValidationError("終了日は開始日以降にしてください");

  if (basis === "sales_pct") {
    return { basis, effectiveOn, startDate, endDate, rates: [{ memberId: null, ratePct: ratePct(fd, "agencyRatePct", "率", { allowZero: false }) }] };
  }
  const rates: { memberId: number; ratePct: string }[] = [];
  for (const [key, value] of fd.entries()) {
    if (!key.startsWith(SHARE_PREFIX)) continue;
    const idText = key.slice(SHARE_PREFIX.length);
    if (!/^\d{1,9}$/.test(idText) || Number(idText) <= 0) throw new v.ValidationError("負担するメンバーの値が正しくありません");
    if (typeof value !== "string" || value.trim() === "") continue;
    if (rates.some((r) => r.memberId === Number(idText))) throw new v.ValidationError("負担するメンバーが重なっています");
    rates.push({ memberId: Number(idText), ratePct: ratePct(fd, key, "負担の率", { allowZero: false }) });
  }
  if (rates.length === 0) throw new v.ValidationError("給与の負担は、負担するメンバーを 1 人以上選んで率を入れてください");
  return { basis, effectiveOn, startDate, endDate, rates };
}
