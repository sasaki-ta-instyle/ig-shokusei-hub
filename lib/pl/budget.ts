import type { AssignmentIn, CompanyIn, RatioIn } from "./types";

export const PERIOD_MONTHS = 6;

export type CompanyBudget = {
  companyId: number;
  /** 担当月数（重なる担当行は足す。上限 6）。 */
  months: number;
  /** 職制の予算（媒体費を除く。利益に入る分）。 */
  budget: number;
  /** 媒体費（預かり分。利益に入れない）。 */
  mediaBudget: number;
};

export type ShokuseiBudget = {
  /** Σ 会社の budget。PL の「予算」。 */
  total: number;
  /** Σ 会社の mediaBudget。別枠「預かり分」。 */
  mediaTotal: number;
  byCompany: CompanyBudget[];
};

/**
 * shokuseiBudget = Σ 担当会社( 売上予算 × 業態比率(職制) × 担当月数 / 6 )
 * 媒体費分（media_pct）は mediaBudget として分け、budget には入れない。
 * 比率が無い業態は 0 扱い（other など）。担当表に無い会社は数えない。
 */
export function shokuseiBudget(input: {
  companies: readonly CompanyIn[];
  ratios: readonly RatioIn[];
  assignments: readonly AssignmentIn[];
}): ShokuseiBudget {
  const companyById = new Map(input.companies.map((c) => [c.id, c]));
  const ratioByType = new Map(input.ratios.map((r) => [r.businessType, r]));

  const monthsByCompany = new Map<number, number>();
  for (const a of input.assignments) {
    if (
      !Number.isInteger(a.startMonth) ||
      !Number.isInteger(a.endMonth) ||
      a.startMonth < 1 ||
      a.endMonth > PERIOD_MONTHS ||
      a.startMonth > a.endMonth
    ) {
      throw new Error(`shokuseiBudget: invalid assignment months ${a.startMonth}-${a.endMonth}`);
    }
    const months = a.endMonth - a.startMonth + 1;
    monthsByCompany.set(a.companyId, Math.min(PERIOD_MONTHS, (monthsByCompany.get(a.companyId) ?? 0) + months));
  }

  const byCompany: CompanyBudget[] = [];
  for (const [companyId, months] of monthsByCompany) {
    const company = companyById.get(companyId);
    if (!company) throw new Error(`shokuseiBudget: unknown company ${companyId}`);
    const ratio = ratioByType.get(company.businessType);
    const ratioPct = ratio?.ratioPct ?? 0;
    const mediaPct = ratio?.mediaPct ?? 0;
    const share = months / PERIOD_MONTHS;
    const gross = Math.round((company.salesBudget * ratioPct * share) / 100);
    const mediaBudget = Math.round((company.salesBudget * mediaPct * share) / 100);
    byCompany.push({ companyId, months, budget: gross - mediaBudget, mediaBudget });
  }
  byCompany.sort((a, b) => a.companyId - b.companyId);

  return {
    total: byCompany.reduce((s, c) => s + c.budget, 0),
    mediaTotal: byCompany.reduce((s, c) => s + c.mediaBudget, 0),
    byCompany,
  };
}
