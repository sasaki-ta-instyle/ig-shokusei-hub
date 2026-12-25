/**
 * 職制 PL（spec §4）。
 * PL = 収入(予算 ＋ 社内売上 ＋ 代行売上) − 支出(人件費 ＋ 社員以外の人件費 ＋ 社内外注 ＋ 社外支出) = 利益。会社別内訳も同じ式。
 * 代行売上 = 代行のプロジェクトの毎月の額（lib/pl/agency.ts）。予算の元には入れず、財布（予算から使う）にも入れない（社内売上と同じ）。
 * 社員以外の人件費 = 社外支出として登録した種類「派遣・業務委託・アルバイト・社長」（lib/pl/expenses.ts）。予算の元には入れない。
 * 媒体費（預かり分）は利益に入れず、別枠で出す。
 */
import { laborBudget, shokuseiBudget, type BudgetBasisIn, type LaborBudget, type ShokuseiBudget } from "./budget";
import { companyRatioBudget, type CompanyRatioLine, type CompanyRatioSet } from "./company-ratio";
import { externalSpend } from "./expenses";
import { agencyActualByCompany, agencyActualTotal, agencyPlanTotal, type AgencyResult } from "./agency";
import { recurringToolSpend } from "./shokusei-tools";
import { staffPaySpend } from "./staff-pay";
import { laborCommitted, laborCost, logHours, recentWeeklyAverageCost, remainingWeeks, expensedHours } from "./labor";
import { internalOrders, internalOrdersCommitted, internalSales, isInternalOrder } from "./orders";
import { NO_COMPANY, type AssignmentIn, type CompanyIn, type CompanyKey, type ExpenseIn, type RatioIn, type TaskIn, type WorkLogIn } from "./types";
import { wallet, type Wallet } from "./wallet";
import type { WageLookup } from "./wage";

/** PL の行（すべて円）。 */
export type PlLines = {
  budget: number;
  internalSales: number;
  /** 代行売上（lib/pl/agency.ts。会社の売上の実績 × 率と、給与の負担）。 */
  agencySales: number;
  laborCost: number;
  /** 社員以外の人件費（社外支出の種類「派遣・業務委託・アルバイト・社長」）。 */
  staffLaborCost: number;
  internalOrders: number;
  /** 社外支出（媒体費と「派遣・業務委託・アルバイト・社長」を除く）。 */
  externalSpend: number;
};

type Totals = { income: number; expense: number; profit: number };

export type PlResult = PlLines & Totals;

export function pl(lines: PlLines): PlResult {
  const income = lines.budget + lines.internalSales + lines.agencySales;
  const expense = lines.laborCost + lines.staffLaborCost + lines.internalOrders + lines.externalSpend;
  return { ...lines, income, expense, profit: income - expense };
}

/**
 * 計画（期初に確定した目標）の行。
 * staffLaborCost = null は社員以外の人件費を分けていない確定（version 1・2）。その分は externalSpend の目標に含まれている。
 * agencySales = null は代行売上の行ができる前の確定（version 1〜3）。その目標は無い（そのころ代行は数えていない）。
 */
export type PlPlanLines = Omit<PlLines, "staffLaborCost" | "agencySales"> & { staffLaborCost: number | null; agencySales: number | null };
export type PlPlanResult = PlPlanLines & Totals;

/** 計画の行を PL に。staffLaborCost が null の確定は社外支出に含まれているので、支出・利益は保存した行の和のまま。 */
export function planPl(lines: PlPlanLines): PlPlanResult {
  const income = lines.budget + lines.internalSales + (lines.agencySales ?? 0);
  const expense = lines.laborCost + (lines.staffLaborCost ?? 0) + lines.internalOrders + lines.externalSpend;
  return { ...lines, income, expense, profit: income - expense };
}

/**
 * plan_snapshots.data の形（期初に確定した計画）。
 * version 4 は代行売上を行として持ち、目標に給与の負担（salary_share）が入っているか（agencySalaryShare）も持つ。
 * version 1〜3 は代行売上を持たない（agencySales = null）。version 3 は社員以外の人件費を行として持つ。version 2 は持たず（社外支出に含む。staffLaborCost = null）、
 * version 1 はさらに月別も持たない（byMonth = null）。version 2〜4 の月別は期の 6 か月。
 */
export type PlPlanSnapshot = {
  version: 1 | 2 | 3 | 4;
  /** 目標の代行売上に給与の負担が入っているか（version 4 だけ持つ。それより前は false）。円を伏せる判定に使う。 */
  agencySalaryShare: boolean;
  lines: PlPlanLines;
  byCompany: { companyId: CompanyKey; lines: PlPlanLines }[];
  byMonth: { month: string; lines: PlPlanLines }[] | null;
};

export type CompanyPl = { companyId: CompanyKey } & PlResult;

export type MediaFrame = {
  /** 預かり分の予算（媒体費）。 */
  budget: number;
  paid: number;
  committed: number;
  /** 使い残し（会社に戻す分。職制の利益にしない）。 */
  unused: number;
};

export type ShokuseiPlInput = {
  shokuseiId: number;
  /** メンバー × 週の時給（実際の給与から。lib/pl/wage.ts）。人件費はログ 1 行ずつこれで数える。 */
  wageOf: WageLookup;
  /** 予算の出し方（期の設定と、この職制の月ごとの給与の合計）。 */
  basis: BudgetBasisIn;
  /** この職制の代行（期の月ごと。lib/pl/agency.ts の computeAgency）。省略は代行のプロジェクトが無い職制。 */
  agency?: AgencyResult;
  /**
   * 期初に決めた会社 × 職制の比率（この職制・この期の分。company_shokusei_ratios）。
   * labor の期で渡されていれば予算 = 会社の売上予算（companies の salesBudget）× 比率 ＋ 固定額。null・省略は未確定。
   */
  companyRatios?: CompanyRatioSet | null;
  companies: readonly CompanyIn[];
  ratios: readonly RatioIn[];
  assignments: readonly AssignmentIn[];
  /** 期内の、この職制が依頼元か受け手のタスク。 */
  tasks: readonly TaskIn[];
  /** 期内の、この職制として書かれたログ。 */
  logs: readonly WorkLogIn[];
  /** 期内の、この職制の社外支出。 */
  expenses: readonly ExpenseIn[];
  /** 財布の見込み計算の基準日 'YYYY-MM-DD'。 */
  today: string;
  /** today を含む週の月曜。 */
  asOfWeekStart: string;
  periodEnd: string;
  /** 社員以外の期間なのに単価（staff_pays）が無い人（主な職制がこの職制。lib/pl/staff-pay.ts）。省略は無し。 */
  missingStaffPayMemberIds?: readonly number[];
};

/** 予算の 2 つの出し方。使っているのは kind の方、もう片方は比べる数字。 */
export type BudgetBasisResult = {
  kind: BudgetBasisIn["kind"];
  /** 売上予算 × 一般比率（理想）。 */
  ratio: ShokuseiBudget;
  /** 今の人件費（法定福利費込み）÷ 人件費の割合。給与の合計が未登録なら null。 */
  labor: LaborBudget | null;
  welfarePct: number;
  laborSharePct: number;
  /** labor で出す期なのに、メンバーの報酬が未登録（予算は 0 になっている）。 */
  missingSalary: boolean;
  /** 今の人件費から出した予算 − 一般比率の予算（理想とのずれ。半期ごとに寄せていく）。labor が null なら null。 */
  gapToRatio: number | null;
  /**
   * 会社 × 職制の比率（labor の期だけ。ratio の期は null）。
   * decided = true：予算は会社の売上予算 × 比率（＋ 固定額）。false：比率が未確定で、今の人件費から仮に出している。
   */
  companyRatio:
    | { decided: true; decidedAt: string; decidedBy: number | null; total: number; lines: CompanyRatioLine[] }
    | { decided: false }
    | null;
  /** 使っている予算が人件費（法定福利費込み）を下回っている額（下回っていなければ 0、給与が未登録なら null）。予算は最低でも人件費を持つ。 */
  shortOfLabor: number | null;
};

/**
 * 予算の出し方を両方計算し、期の設定（basis.kind）の方を PL の予算にする。
 * labor の期：会社 × 職制の比率が決まっていれば 売上予算 × 比率 ＋ 固定額（companyRatioBudget）。
 * 未確定なら今の人件費から出した予算（laborBudget）を仮に使う。給与の合計も未登録なら予算は 0
 * （missingSalary で画面に出し、計画の確定は止める）。今の人件費の予算は比べる数字と shortOfLabor に使う。
 */
export function selectBudget(input: ShokuseiPlInput): { budget: ShokuseiBudget; basis: BudgetBasisResult } {
  const ratio = shokuseiBudget(input);
  const labor = laborBudget({ basis: input.basis, ratioBudget: ratio, logs: input.logs, shokuseiId: input.shokuseiId });
  const isLabor = input.basis.kind === "labor";
  const saved = isLabor && input.companyRatios ? input.companyRatios : null;
  const decided = saved
    ? companyRatioBudget({
        ratios: saved.rows,
        salesBudgetByCompany: new Map(input.companies.map((c) => [c.id, c.salesBudget])),
        ratioBudget: ratio,
      })
    : null;
  const missingSalary = isLabor && decided === null && labor === null;
  const budget: ShokuseiBudget = !isLabor
    ? ratio
    : decided
      ? { total: decided.total, mediaTotal: decided.mediaTotal, byCompany: decided.byCompany }
      : (labor ?? { total: 0, mediaTotal: ratio.mediaTotal, byCompany: ratio.byCompany.map((c) => ({ ...c, budget: 0 })) });
  return {
    budget,
    basis: {
      kind: input.basis.kind,
      ratio,
      labor,
      welfarePct: input.basis.welfarePct,
      laborSharePct: input.basis.laborSharePct,
      missingSalary,
      companyRatio: !isLabor
        ? null
        : saved && decided
          ? { decided: true, decidedAt: saved.decidedAt, decidedBy: saved.decidedBy, total: decided.total, lines: decided.lines }
          : { decided: false },
      gapToRatio: labor ? labor.total - ratio.total : null,
      shortOfLabor: labor ? Math.max(0, labor.laborWithWelfare - budget.total) : null,
    },
  };
}

export type ShokuseiPlResult = {
  /** PL に使っている予算（basis.kind の方）。 */
  budget: ShokuseiBudget;
  basis: BudgetBasisResult;
  /** 実績の PL（社外支出は paid のみ）。 */
  actual: PlResult;
  byCompany: CompanyPl[];
  wallet: Wallet;
  media: MediaFrame;
  /** 人件費に入れた時間（この職制として書かれた、承認済みのログ）。 */
  laborHours: number;
  /** 時給が引けないログがある（その分は人件費・約束済みに入っていない。時間には入っている）。 */
  missingWage: boolean;
  /** laborHours のうち、経費で持つ人（グレード I・社員以外）の時間。人件費の円には入らない（社員以外の人件費＝社外支出の種類「派遣・業務委託・アルバイト・社長」で持つ）。 */
  expensedHours: number;
  /** 社外支出のうち職制インフラ（毎月）の分（lib/pl/shokusei-tools.ts）。 */
  recurringTool: { paid: number; committed: number };
  /** 社員以外の人件費のうち、単価から自動で入れた分（lib/pl/staff-pay.ts）。 */
  staffPay: { paid: number; committed: number };
  /** 社員以外の期間なのに単価が無い人。その分は社員以外の人件費に入っていない。 */
  missingStaffPayMemberIds: readonly number[];
  /** 代行（実績の合計は actual.agencySales、目標の合計は plan）。代行のプロジェクトが無ければ null。 */
  agency: (AgencyResult & { plan: number }) | null;
};

const keyOf = (companyId: number | null): CompanyKey => companyId ?? NO_COMPANY;

/** 職制×期の PL・会社別内訳・財布・預かり分をまとめて出す。 */
export function computeShokuseiPl(input: ShokuseiPlInput): ShokuseiPlResult {
  const { shokuseiId: id, wageOf } = input;
  const { budget, basis } = selectBudget(input);
  const spend = externalSpend(input.expenses, id);
  const labor = laborCost(input.logs, id, wageOf);
  const agency = input.agency && input.agency.contracts.length > 0 ? input.agency : null;
  const agencyByCompany = agency ? agencyActualByCompany(agency) : new Map<number, number>();

  const actual = pl({
    budget: budget.total,
    internalSales: internalSales(input.tasks, id),
    agencySales: agency ? agencyActualTotal(agency) : 0,
    laborCost: labor.cost,
    staffLaborCost: spend.staffPaid,
    internalOrders: internalOrders(input.tasks, id),
    externalSpend: spend.paid,
  });

  // ── 会社別 ──
  const keys = new Set<CompanyKey>();
  budget.byCompany.forEach((c) => keys.add(c.companyId));
  input.tasks.filter(isInternalOrder).forEach((t) => keys.add(keyOf(t.companyId)));
  input.logs.filter((l) => l.shokuseiId === id).forEach((l) => keys.add(keyOf(l.companyId)));
  input.expenses.filter((e) => e.shokuseiId === id && e.kind !== "media").forEach((e) => keys.add(keyOf(e.companyId)));
  agencyByCompany.forEach((_, companyId) => keys.add(companyId));

  const byCompany: CompanyPl[] = [...keys]
    .map((key) => {
      const tasks = input.tasks.filter((t) => keyOf(t.companyId) === key);
      const logs = input.logs.filter((l) => keyOf(l.companyId) === key);
      const expenses = input.expenses.filter((e) => keyOf(e.companyId) === key);
      const companySpend = externalSpend(expenses, id);
      const result = pl({
        budget: key === NO_COMPANY ? 0 : (budget.byCompany.find((c) => c.companyId === key)?.budget ?? 0),
        internalSales: internalSales(tasks, id),
        agencySales: key === NO_COMPANY ? 0 : (agencyByCompany.get(key) ?? 0),
        laborCost: laborCost(logs, id, wageOf).cost,
        staffLaborCost: companySpend.staffPaid,
        internalOrders: internalOrders(tasks, id),
        externalSpend: companySpend.paid,
      });
      return { companyId: key, ...result };
    })
    .sort((a, b) => (a.companyId === NO_COMPANY ? 1 : b.companyId === NO_COMPANY ? -1 : a.companyId - b.companyId));

  // ── 財布 ──
  const avg = recentWeeklyAverageCost(input.logs, id, input.asOfWeekStart, wageOf);
  const weeksLeft = remainingWeeks(input.today, input.periodEnd);
  const w = wallet({
    budget: budget.total,
    used: { labor: actual.laborCost, staff: spend.staffPaid, orders: actual.internalOrders, external: spend.paid },
    committed: {
      labor: laborCommitted(avg.cost, weeksLeft),
      staff: spend.staffCommitted,
      orders: internalOrdersCommitted(input.tasks, id),
      external: spend.committed,
    },
  });

  return {
    budget,
    basis,
    actual,
    byCompany,
    wallet: w,
    media: {
      budget: budget.mediaTotal,
      paid: spend.mediaPaid,
      committed: spend.mediaCommitted,
      unused: budget.mediaTotal - spend.mediaPaid - spend.mediaCommitted,
    },
    laborHours: logHours(input.logs, id),
    missingWage: labor.missingWage || avg.missingWage,
    expensedHours: expensedHours(input.logs, id, wageOf),
    recurringTool: recurringToolSpend(input.expenses, id),
    staffPay: staffPaySpend(input.expenses, id),
    missingStaffPayMemberIds: input.missingStaffPayMemberIds ?? [],
    agency: agency ? { ...agency, plan: agencyPlanTotal(agency) } : null,
  };
}
