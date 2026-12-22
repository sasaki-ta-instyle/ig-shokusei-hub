/**
 * 職制 PL の月別（職制 PL 雛形のスプレッドシートと同じ「月ごとの計画・実績・前年」）。純関数。
 *
 * 月の決め方：
 *   予算収入   = 会社ごとの予算を、担当表で担当している月に均等に割る（合計は期の予算と一致）。
 *                今の人件費から出す期（basis = labor）は、期の予算を各月の人件費（法定福利費込み）の比で割る
 *   社内売上・社内外注 = 検収日の月
 *   代行売上   = その月の額（lib/pl/agency.ts。sales_pct は会社のその月の売上の実績 × 率、salary_share はその月の月収 × 負担の率）
 *   人件費     = ログの週の月曜の月（期に入れるかどうかと同じ基準）。円はその月のログ 1 行ずつのコストの合計（合計が期の人件費と一致）
 *   社員以外の人件費・社外支出 = 支払日（予定日）の月。期の外の日付は最初か最後の月に寄せる
 *
 * 月別の計画（計画を確定したときに保存）：
 *   予算収入・社内売上 = 実績と同じ置き方
 *   代行売上   = 代行の目標（sales_pct は会社の売上予算を 6 か月に均等に割った額 × 率、salary_share は期の開始日の月収 × 負担の率）
 *   人件費     = 使った分はその月、約束済み（見込み）は今日から期末までの日数で各月に割る
 *   社内外注   = 検収済みは検収日の月、未検収（中止を除く）は締め切りの月。締め切りが無いものは期の最後の月
 *   社員以外の人件費・社外支出 = 払った分・約束済みとも支払日（予定日）の月
 * どの行も、月の合計は期の計画・実績の行と必ず一致させる（割り算の端数は allocate で配る）。
 */
import { PERIOD_MONTHS } from "./budget";
import { externalSpend } from "./expenses";
import { laborCost } from "./labor";
import { internalOrders, internalSales, isInternalOrder } from "./orders";
import { allocate, monthEnd, monthIndexClamped, monthOf, monthStart } from "./months";
import { agencyMonthly, type AgencyResult } from "./agency";
import { pl, planPl, selectBudget, type PlLines, type PlPlanLines, type PlPlanResult, type PlResult, type ShokuseiPlInput, type ShokuseiPlResult } from "./pl";

/** 予算収入の月別（会社ごとに担当月へ均等割り → 足し上げ）。 */
export function monthlyBudget(input: ShokuseiPlInput, months: readonly string[]): number[] {
  assertSixMonths(months);
  const { budget, basis } = selectBudget(input);
  // 今の人件費から出す予算は、毎月の人件費（法定福利費込み）の比で割る（入社・昇給の月から増える）。人件費が無い期は均等
  if (input.basis.kind === "labor") {
    const weights = basis.labor?.byMonth.map((m) => m.laborWithWelfare) ?? [];
    return allocate(budget.total, weights.some((w) => w > 0) ? weights : months.map(() => 1));
  }
  const out = months.map(() => 0);
  for (const c of budget.byCompany) {
    // 重なる担当行は足す（shokuseiBudget と同じ数え方）。月の重みは「その月を担当している行の数」
    const weights = months.map(() => 0);
    for (const a of input.assignments) {
      if (a.companyId !== c.companyId) continue;
      for (let m = a.startMonth; m <= a.endMonth; m++) weights[m - 1] += 1;
    }
    allocate(c.budget, weights).forEach((v, i) => (out[i] += v));
  }
  return out;
}

/** 期の中で月ごとに分ける（期の外は端の月に寄せる）。 */
function bucket<T>(items: readonly T[], months: readonly string[], dateOf: (t: T) => string | null): T[][] {
  const out: T[][] = months.map(() => []);
  for (const t of items) {
    const d = dateOf(t);
    if (d === null) continue;
    out[monthIndexClamped(months, d)].push(t);
  }
  return out;
}

/** 人件費の月別：その月（ログの週の月曜の月）のログ 1 行ずつのコストの合計。足すと期の人件費 total と一致する。 */
function monthlyLabor(input: ShokuseiPlInput, months: readonly string[], total: number): number[] {
  const out = bucket(input.logs, months, (l) => l.weekStart).map((logs) => laborCost(logs, input.shokuseiId, input.wageOf).cost);
  if (out.reduce((s, v) => s + v, 0) !== total) throw new Error("monthlyLabor: monthly labor does not add up to the period");
  return out;
}

/** 代行の月別（実績・目標）。代行が無ければ 0。代行の月が期の月と違えば投げる（別の期の数字を混ぜない）。 */
function monthlyAgency(agency: AgencyResult | undefined, months: readonly string[], kind: "actual" | "plan"): number[] {
  if (!agency || agency.contracts.length === 0) return months.map(() => 0);
  if (agency.months.length !== months.length || agency.months.some((m, i) => m !== months[i])) {
    throw new Error("monthlyAgency: agency months do not match the period");
  }
  return agencyMonthly(agency, kind);
}

/** 月別の実績（期の実績 result.actual と合計が一致する）。 */
export function monthlyActual(input: ShokuseiPlInput, result: ShokuseiPlResult, months: readonly string[]): PlResult[] {
  assertSixMonths(months);
  const id = input.shokuseiId;
  const budget = monthlyBudget(input, months);
  const accepted = bucket(input.tasks, months, (t) => t.acceptedAt);
  const paid = bucket(
    input.expenses.filter((e) => e.status === "paid"),
    months,
    (e) => e.spentOn,
  );
  const labor = monthlyLabor(input, months, result.actual.laborCost);
  const agency = monthlyAgency(input.agency, months, "actual");
  if (agency.reduce((s, v) => s + v, 0) !== result.actual.agencySales) throw new Error("monthlyActual: monthly agency does not add up to the period");
  return months.map((_, i) => {
    const spend = externalSpend(paid[i], id);
    return pl({
      budget: budget[i],
      internalSales: internalSales(accepted[i], id),
      agencySales: agency[i],
      laborCost: labor[i],
      staffLaborCost: spend.staffPaid,
      internalOrders: internalOrders(accepted[i], id),
      externalSpend: spend.paid,
    });
  });
}

/** 今日から各月の末日までに残っている日数（今日を含む。過ぎた月は 0）。 */
function remainingDays(months: readonly string[], today: string): number[] {
  return months.map((m) => {
    const end = monthEnd(m);
    if (end < today) return 0;
    const from = monthStart(m) > today ? monthStart(m) : today;
    return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  });
}

/**
 * 月別の計画（「計画を確定」した時点の見込みを月に置いたもの）。
 * 合計は planSnapshotFrom の lines と一致する。
 */
export function monthlyPlanLines(input: ShokuseiPlInput, result: ShokuseiPlResult, months: readonly string[]): PlLines[] {
  assertSixMonths(months);
  const id = input.shokuseiId;
  const actual = monthlyActual(input, result, months);
  const w = result.wallet;

  const laborCommittedTotal = w.committedBreakdown.labor;
  const days = remainingDays(months, input.today);
  const laborCommitted = days.every((d) => d === 0)
    ? (() => {
        if (laborCommittedTotal !== 0) throw new Error("monthlyPlanLines: labor committed after period end");
        return months.map(() => 0);
      })()
    : allocate(laborCommittedTotal, days);

  const lastMonth = months[months.length - 1];
  const openOrders = bucket(
    input.tasks.filter((t) => isInternalOrder(t) && t.requesterShokuseiId === id && t.acceptedAt === null && !t.canceled),
    months,
    (t) => t.dueDate ?? monthEnd(lastMonth),
  ).map((ts) => ts.reduce((s, t) => s + (t.orderAmount ?? 0), 0));

  const plannedSpend = bucket(
    input.expenses.filter((e) => e.status === "planned" || e.status === "committed"),
    months,
    (e) => e.spentOn,
  ).map((es) => externalSpend(es, id));
  const agencyPlan = monthlyAgency(input.agency, months, "plan");

  return months.map((_, i) => ({
    budget: actual[i].budget,
    internalSales: actual[i].internalSales,
    agencySales: agencyPlan[i],
    laborCost: actual[i].laborCost + laborCommitted[i],
    staffLaborCost: actual[i].staffLaborCost + plannedSpend[i].staffCommitted,
    internalOrders: actual[i].internalOrders + openOrders[i],
    externalSpend: actual[i].externalSpend + plannedSpend[i].committed,
  }));
}

function assertSixMonths(months: readonly string[]) {
  if (months.length !== PERIOD_MONTHS) throw new Error(`monthly: period must have ${PERIOD_MONTHS} months (got ${months.length})`);
  months.forEach((m) => monthOf(`${m}-01`));
}

/** PL の行を足し上げる（半期計・通期計）。 */
export function sumPl(results: readonly PlLines[]): PlResult {
  return pl({
    budget: results.reduce((s, r) => s + r.budget, 0),
    internalSales: results.reduce((s, r) => s + r.internalSales, 0),
    agencySales: results.reduce((s, r) => s + r.agencySales, 0),
    laborCost: results.reduce((s, r) => s + r.laborCost, 0),
    staffLaborCost: results.reduce((s, r) => s + r.staffLaborCost, 0),
    internalOrders: results.reduce((s, r) => s + r.internalOrders, 0),
    externalSpend: results.reduce((s, r) => s + r.externalSpend, 0),
  });
}

/**
 * 計画の行を足し上げる（通期計の目標）。社員以外の人件費は、どれか 1 つでも分けていない確定（null）なら null
 * （その分は社外支出の目標に入っているので、足すと二重にも抜けにもなる）。代行売上は、どの確定も持たない（null）ときだけ null。
 * 持たない確定（version 1〜3）はそのころ代行を数えていない＝ 0 なので、持つ確定の分だけを足す（収入の計とそろえる）。
 */
export function sumPlanPl(plans: readonly PlPlanLines[]): PlPlanResult {
  const staff = plans.every((p) => p.staffLaborCost !== null) ? plans.reduce((s, p) => s + (p.staffLaborCost ?? 0), 0) : null;
  // 代行売上も社員以外の人件費と同じ：どれかが行のできる前の確定（null）なら、合計の目標は作らない
  const agency = plans.every((p) => p.agencySales !== null) ? plans.reduce((s, p) => s + (p.agencySales ?? 0), 0) : null;
  return planPl({
    budget: plans.reduce((s, r) => s + r.budget, 0),
    internalSales: plans.reduce((s, r) => s + r.internalSales, 0),
    agencySales: agency,
    laborCost: plans.reduce((s, r) => s + r.laborCost, 0),
    staffLaborCost: staff,
    internalOrders: plans.reduce((s, r) => s + r.internalOrders, 0),
    externalSpend: plans.reduce((s, r) => s + r.externalSpend, 0),
  });
}
