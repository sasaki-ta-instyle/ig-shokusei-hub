import { allocate } from "./months";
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

// ─── 今の人件費から出す予算（design.md §4-8 の仮説） ───────────────────────

/** 予算の出し方の入力。どちらの出し方でも、もう片方は比べる数字として出す。 */
export type BudgetBasisIn = {
  kind: "ratio" | "labor";
  /**
   * 期の 6 か月それぞれの職制の給与の合計（円、法定福利費を含まない）。メンバーの報酬から自動で出す（lib/pl/payroll.ts）。
   * 報酬の付いた人が 1 人もいなければ null（未登録）。
   */
  salaryByMonth: readonly number[] | null;
  /** 期の 6 か月それぞれの家賃補助 ＋ 交通費の合計（法定福利費を掛ける）。省略は 0。 */
  allowanceByMonth?: readonly number[];
  /** 期の 6 か月それぞれの確定拠出 ＋ 1 人あたりの費用の合計（法定福利費を掛けない）。省略は 0。 */
  unwelfaredByMonth?: readonly number[];
  /** 法定福利費の率（%）。 */
  welfarePct: number;
  /** 人件費の割合（%、0 より大きい）。 */
  laborSharePct: number;
};

/**
 * 1 か月分の人件費。法定福利費は（給与 ＋ 家賃補助・交通費）にだけ掛ける（確定拠出・1 人あたりの費用には掛けない）。
 * laborWithWelfare = salary ＋ allowance ＋ welfare ＋ unwelfared。
 */
export type LaborMonth = { salary: number; allowance: number; welfare: number; unwelfared: number; laborWithWelfare: number };

export type LaborBudget = ShokuseiBudget & {
  /** 期の給与（月収）の合計。 */
  baseSalary: number;
  /** 法定福利費（会社負担分。給与・家賃補助・交通費に掛ける）。 */
  welfare: number;
  /** 人件費（法定福利費込み）= 給与 ＋ 家賃補助・交通費 ＋ 法定福利費 ＋ 確定拠出・1 人あたりの費用。予算はこれを下回らないように持つ（最低限の額）。 */
  laborWithWelfare: number;
  /** 月ごと（期の 6 か月の順）。法定福利費は月ごとに丸め、期の値はその合計。 */
  byMonth: LaborMonth[];
};

/**
 * 予算 = 人件費（法定福利費込み）÷ 人件費の割合。
 * どの法人が出すか（会社別の予算）は、その職制のログの時間の比で分ける（会社の付いていないログは数えない）。
 * ログが無いうちは担当表の月数の比で分ける。どちらも無ければ会社別には分けない（byCompany は空、total だけ）。
 * 媒体費（預かり分）は出し方によらず、売上予算 × 媒体費の比率（ratioBudget の mediaBudget）をそのまま使う。
 */
export function laborBudget(input: {
  basis: BudgetBasisIn;
  ratioBudget: ShokuseiBudget;
  logs: readonly { shokuseiId: number; companyId: number | null; hours: number }[];
  shokuseiId: number;
}): LaborBudget | null {
  const { salaryByMonth, welfarePct, laborSharePct } = input.basis;
  if (salaryByMonth === null) return null;
  const allowanceByMonth = input.basis.allowanceByMonth ?? salaryByMonth.map(() => 0);
  const unwelfaredByMonth = input.basis.unwelfaredByMonth ?? salaryByMonth.map(() => 0);
  for (const [name, list] of [["salaryByMonth", salaryByMonth], ["allowanceByMonth", allowanceByMonth], ["unwelfaredByMonth", unwelfaredByMonth]] as const) {
    if (list.length !== PERIOD_MONTHS) throw new Error(`laborBudget: ${name} must have ${PERIOD_MONTHS} months (got ${list.length})`);
    for (const v of list) if (!Number.isInteger(v) || v < 0) throw new Error(`laborBudget: invalid ${name} ${v}`);
  }
  if (!Number.isFinite(welfarePct) || welfarePct < 0 || welfarePct > 100) throw new Error(`laborBudget: invalid welfarePct ${welfarePct}`);
  if (!Number.isFinite(laborSharePct) || laborSharePct <= 0 || laborSharePct > 100) {
    throw new Error(`laborBudget: invalid laborSharePct ${laborSharePct}`);
  }
  const byMonth: LaborMonth[] = salaryByMonth.map((salary, i) => {
    const allowance = allowanceByMonth[i];
    const unwelfared = unwelfaredByMonth[i];
    const welfare = Math.round(((salary + allowance) * welfarePct) / 100);
    return { salary, allowance, welfare, unwelfared, laborWithWelfare: salary + allowance + welfare + unwelfared };
  });
  const baseSalary = byMonth.reduce((s, m) => s + m.salary, 0);
  const welfare = byMonth.reduce((s, m) => s + m.welfare, 0);
  const laborWithWelfare = byMonth.reduce((s, m) => s + m.laborWithWelfare, 0);
  const total = Math.round((laborWithWelfare * 100) / laborSharePct);

  // 会社ごとの重み：ログの時間（0.5 刻みを 2 倍して整数に）→ 無ければ担当表の月数
  const weights = new Map<number, number>();
  for (const l of input.logs) {
    if (l.shokuseiId !== input.shokuseiId || l.companyId === null) continue;
    weights.set(l.companyId, (weights.get(l.companyId) ?? 0) + Math.round(l.hours * 2));
  }
  if ([...weights.values()].every((w) => w === 0)) {
    weights.clear();
    for (const c of input.ratioBudget.byCompany) if (c.months > 0) weights.set(c.companyId, c.months);
  }
  const ids = [...new Set([...weights.keys(), ...input.ratioBudget.byCompany.map((c) => c.companyId)])].sort((a, b) => a - b);
  const shares = ids.map((id) => weights.get(id) ?? 0);
  const amounts = shares.some((w) => w > 0) ? allocate(total, shares) : ids.map(() => 0);
  const byCompany: CompanyBudget[] = ids
    .map((companyId, i) => {
      const ratio = input.ratioBudget.byCompany.find((c) => c.companyId === companyId);
      return { companyId, months: ratio?.months ?? 0, budget: amounts[i], mediaBudget: ratio?.mediaBudget ?? 0 };
    })
    .filter((c) => c.budget !== 0 || c.mediaBudget !== 0);

  return {
    total,
    mediaTotal: input.ratioBudget.mediaTotal,
    byCompany,
    baseSalary,
    welfare,
    laborWithWelfare,
    byMonth,
  };
}

/** 今の人件費の内訳（期の合計）：給与・家賃補助と交通費・法定福利費・確定拠出と 1 人あたりの費用。画面の内訳に使う。 */
export function laborBreakdown(labor: Pick<LaborBudget, "byMonth">): { salary: number; allowance: number; welfare: number; unwelfared: number } {
  return labor.byMonth.reduce(
    (t, m) => ({ salary: t.salary + m.salary, allowance: t.allowance + m.allowance, welfare: t.welfare + m.welfare, unwelfared: t.unwelfared + m.unwelfared }),
    { salary: 0, allowance: 0, welfare: 0, unwelfared: 0 },
  );
}
