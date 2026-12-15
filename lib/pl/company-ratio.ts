/**
 * 会社 × 職制の比率で出す予算（純関数）。予算の出し方が labor の期に使う。
 *
 * 期初に決める（decideCompanyRatios）：
 *   今の人件費から出した予算（laborBudget）の会社別の額を、その会社の売上予算で割って比率にする。
 *   比率 = 会社別の額 ÷ 売上予算 × 100（小数 8 桁で丸める。company_shokusei_ratios.ratio_pct numeric(12,8)）。
 *   売上予算が 0 の会社（グループ本体など）は比率が出せないので、会社別の額をそのまま固定額（グループ本体の負担）にする。
 *
 * 期中の予算（companyRatioBudget）：
 *   予算 = Σ round(売上予算 × 比率 / 100) ＋ Σ 固定額。売上予算が変われば、その会社の分だけ比例して変わる。
 *   人を採っても比率は変わらないので、予算は増えない（人件費は比べる数字としてだけ使う）。
 *   媒体費（預かり分）は出し方によらず ratioBudget（売上予算 × 媒体費の比率）をそのまま使う。
 *
 * 決めた直後は、予算の合計 = laborBudget.total（丸めの差は会社ごとに 1 円以内）。
 */
import type { CompanyBudget, LaborBudget, ShokuseiBudget } from "./budget";

/** 会社 1 社分の比率か固定額（どちらか一方だけ）。 */
export type CompanyRatioIn = { companyId: number; ratioPct: number | null; fixedAmount: number | null };

/** 保存済みの比率（職制 × 期の分）。 */
export type CompanyRatioSet = {
  /** 決めた日時 ISO 文字列。 */
  decidedAt: string;
  decidedBy: number | null;
  rows: readonly CompanyRatioIn[];
};

/** 予算の会社別の 1 行（画面の内訳）。 */
export type CompanyRatioLine = {
  companyId: number;
  /** その期の売上予算（円）。 */
  salesBudget: number;
  ratioPct: number | null;
  fixedAmount: number | null;
  /** この会社から出る予算（円）。 */
  amount: number;
};

export type CompanyRatioBudget = ShokuseiBudget & { lines: CompanyRatioLine[] };

/** 比率の小数の桁（DB の numeric(12,8) と同じ）。 */
export const RATIO_SCALE = 8;
/** numeric(12,8) に入る上限（未満）。 */
const RATIO_MAX = 10_000;

const roundRatio = (pct: number) => Math.round(pct * 10 ** RATIO_SCALE) / 10 ** RATIO_SCALE;

function salesOf(map: ReadonlyMap<number, number>, companyId: number, where: string): number | undefined {
  const v = map.get(companyId);
  if (v === undefined) return undefined;
  if (!Number.isInteger(v) || v < 0) throw new Error(`${where}: invalid salesBudget ${v} (company ${companyId})`);
  return v;
}

function assertRow(r: CompanyRatioIn, where: string) {
  if ((r.ratioPct === null) === (r.fixedAmount === null)) {
    throw new Error(`${where}: company ${r.companyId} must have exactly one of ratioPct / fixedAmount`);
  }
  if (r.ratioPct !== null && (!Number.isFinite(r.ratioPct) || r.ratioPct < 0 || r.ratioPct >= RATIO_MAX)) {
    throw new Error(`${where}: invalid ratioPct ${r.ratioPct} (company ${r.companyId})`);
  }
  if (r.fixedAmount !== null && (!Number.isInteger(r.fixedAmount) || r.fixedAmount < 0)) {
    throw new Error(`${where}: invalid fixedAmount ${r.fixedAmount} (company ${r.companyId})`);
  }
}

/**
 * 期初に決める：laborBudget の会社別の額と売上予算から、会社ごとの比率（売上予算 > 0）か固定額（売上予算 = 0・見つからない）を出す。
 * 会社別の額が 0 の会社は行を作らない。会社別に分けられていない（会社別の合計が total と合わない）ときは throw。
 */
export function decideCompanyRatios(input: { labor: LaborBudget; salesBudgetByCompany: ReadonlyMap<number, number> }): CompanyRatioIn[] {
  const where = "decideCompanyRatios";
  const { labor } = input;
  const split = labor.byCompany.reduce((s, c) => s + c.budget, 0);
  if (split !== labor.total) {
    throw new Error(`${where}: labor budget is not split by company (total ${labor.total}, by company ${split})`);
  }
  const out: CompanyRatioIn[] = [];
  for (const c of [...labor.byCompany].sort((a, b) => a.companyId - b.companyId)) {
    if (!Number.isInteger(c.budget) || c.budget < 0) throw new Error(`${where}: invalid company budget ${c.budget} (company ${c.companyId})`);
    if (c.budget === 0) continue;
    const sales = salesOf(input.salesBudgetByCompany, c.companyId, where) ?? 0;
    const row: CompanyRatioIn =
      sales > 0
        ? { companyId: c.companyId, ratioPct: roundRatio((c.budget * 100) / sales), fixedAmount: null }
        : { companyId: c.companyId, ratioPct: null, fixedAmount: c.budget };
    assertRow(row, where);
    out.push(row);
  }
  return out;
}

/**
 * 予算 = Σ round(売上予算 × ratioPct / 100) ＋ Σ fixedAmount。媒体費（mediaBudget）は ratioBudget の値をそのまま使う。
 * 比率の行の会社の売上予算が見つからなければ throw（未登録の会社は 0 として渡すこと）。
 */
export function companyRatioBudget(input: {
  ratios: readonly CompanyRatioIn[];
  salesBudgetByCompany: ReadonlyMap<number, number>;
  ratioBudget: ShokuseiBudget;
}): CompanyRatioBudget {
  const where = "companyRatioBudget";
  const seen = new Set<number>();
  const lines: CompanyRatioLine[] = [];
  for (const r of input.ratios) {
    assertRow(r, where);
    if (seen.has(r.companyId)) throw new Error(`${where}: duplicate company ${r.companyId}`);
    seen.add(r.companyId);
    const sales = salesOf(input.salesBudgetByCompany, r.companyId, where);
    if (r.ratioPct !== null && sales === undefined) throw new Error(`${where}: unknown company ${r.companyId}`);
    const amount = r.ratioPct !== null ? Math.round(((sales ?? 0) * r.ratioPct) / 100) : r.fixedAmount!;
    lines.push({ companyId: r.companyId, salesBudget: sales ?? 0, ratioPct: r.ratioPct, fixedAmount: r.fixedAmount, amount });
  }
  lines.sort((a, b) => a.companyId - b.companyId);

  const ids = [...new Set([...lines.map((l) => l.companyId), ...input.ratioBudget.byCompany.map((c) => c.companyId)])].sort((a, b) => a - b);
  const byCompany: CompanyBudget[] = ids
    .map((companyId) => {
      const ratio = input.ratioBudget.byCompany.find((c) => c.companyId === companyId);
      return {
        companyId,
        months: ratio?.months ?? 0,
        budget: lines.find((l) => l.companyId === companyId)?.amount ?? 0,
        mediaBudget: ratio?.mediaBudget ?? 0,
      };
    })
    .filter((c) => c.budget !== 0 || c.mediaBudget !== 0);

  return {
    total: lines.reduce((s, l) => s + l.amount, 0),
    mediaTotal: input.ratioBudget.mediaTotal,
    byCompany,
    lines,
  };
}

/** 管理画面の表：1 職制 × 1 会社の保存済みの行。 */
export type CompanyRatioCell = CompanyRatioIn & { shokuseiId: number };

export type CompanyRatioSummary = {
  /** 会社ごと：全職制の比率の合計（%）・固定額の合計（グループ本体の負担）・予算の合計。 */
  byCompany: { companyId: number; salesBudget: number; ratioPctTotal: number; fixedTotal: number; amountTotal: number }[];
  /** 職制ごとの予算（媒体費を除く）。 */
  byShokusei: { shokuseiId: number; total: number }[];
  /** 全職制の予算の合計。 */
  total: number;
};

/** 会社 × 職制の比率の表を、会社ごと・職制ごとにまとめる（companyRatioBudget と同じ丸め）。 */
export function summarizeCompanyRatios(input: {
  cells: readonly CompanyRatioCell[];
  salesBudgetByCompany: ReadonlyMap<number, number>;
}): CompanyRatioSummary {
  const empty: ShokuseiBudget = { total: 0, mediaTotal: 0, byCompany: [] };
  const byShokuseiCells = new Map<number, CompanyRatioCell[]>();
  for (const c of input.cells) {
    const list = byShokuseiCells.get(c.shokuseiId);
    if (list) list.push(c);
    else byShokuseiCells.set(c.shokuseiId, [c]);
  }
  const companies = new Map<number, CompanyRatioSummary["byCompany"][number]>();
  const byShokusei: CompanyRatioSummary["byShokusei"] = [];
  for (const [shokuseiId, cells] of [...byShokuseiCells].sort((a, b) => a[0] - b[0])) {
    const b = companyRatioBudget({ ratios: cells, salesBudgetByCompany: input.salesBudgetByCompany, ratioBudget: empty });
    byShokusei.push({ shokuseiId, total: b.total });
    for (const l of b.lines) {
      const c = companies.get(l.companyId) ?? { companyId: l.companyId, salesBudget: l.salesBudget, ratioPctTotal: 0, fixedTotal: 0, amountTotal: 0 };
      c.ratioPctTotal = roundRatio(c.ratioPctTotal + (l.ratioPct ?? 0));
      c.fixedTotal += l.fixedAmount ?? 0;
      c.amountTotal += l.amount;
      companies.set(l.companyId, c);
    }
  }
  return {
    byCompany: [...companies.values()].sort((a, b) => a.companyId - b.companyId),
    byShokusei,
    total: byShokusei.reduce((s, x) => s + x.total, 0),
  };
}
