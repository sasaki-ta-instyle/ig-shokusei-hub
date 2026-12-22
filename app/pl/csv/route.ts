/**
 * 職制 PL の CSV（UTF-8 BOM 付き。金額は円）。GET /pl/csv?shokusei=&period=
 * 未ログイン 401 / 権限外（他職制）403 / 不正な指定 400。
 * 人件費・社員以外の人件費の円と、引き算で人件費が出る円（支出の計・利益・社内外注・社外支出・財布の使った/約束済み/残り・会社別の使い道）は
 * cost.viewTotal（admin・自職制の chief/lead）だけ。ほかの人には空欄・列なし（時間は中身に書く）。判定は ../_lib/visibility.ts（画面と同じ）。
 * 代行売上は、給与の負担が入る職制では代行売上と収入の計も同じく cost.viewTotal の人だけ。会社の売上の実績・率はどの人の CSV にも出さない。
 */
import { showGeneralRatio } from "@/lib/general-ratio";
import { csvResponse, type CsvCell } from "@/lib/csv";
import { monthLabel, monthOf, NO_COMPANY, type PlPlanResult, type PlResult } from "@/lib/pl";
import { getShokuseiMonthly, getShokuseiPl, loadAgencyLaborDerived } from "@/lib/pl/queries";
import { todayIso } from "@/lib/dates";
import { MONTHLY_ITEMS } from "../_components/MonthlyPl";
import { requireActor } from "@/lib/session";
import { can } from "@/lib/authz";
import { db, schema } from "@/db/client";
import { BadParam, getPlanSnapshot, resolvePlContext } from "../_lib/context";
import { plRows } from "../_lib/rows";
import { plKeyVisible, walletView } from "../_lib/visibility";

export async function GET(req: Request) {
  const actor = await requireActor();
  const url = new URL(req.url);
  let ctx;
  try {
    ctx = await resolvePlContext(actor, { shokusei: url.searchParams.get("shokusei"), period: url.searchParams.get("period") });
  } catch (err) {
    if (err instanceof BadParam) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
  if (!ctx) return Response.json({ error: "期がありません" }, { status: 404 });
  const [result, plan, companies, agencyLaborDerived] = await Promise.all([
    getShokuseiPl(ctx.shokusei.id, ctx.period.id),
    getPlanSnapshot(ctx.shokusei.id, ctx.period.id),
    db.select({ id: schema.companies.id, name: schema.companies.name }).from(schema.companies),
    loadAgencyLaborDerived(ctx.shokusei.id),
  ]);
  const showLabor = can(actor, "cost.viewTotal", { shokuseiId: ctx.shokusei.id, ownerMemberId: null });
  const view = { showLabor, agencyLaborDerived };
  const yen = (v: number | "unset" | "hidden" | "none" | null): CsvCell => (v === "unset" ? "未設定" : v === "hidden" || v === "none" ? null : v);

  const rows: CsvCell[][] = [["項目", "中身", "期初（目標）（円）", "実績（円）", "差（円）"]];
  for (const r of plRows(result.actual, plan?.snapshot ?? null, null, result.basis, {
    show: showLabor,
    hours: `${result.laborHours}h`,
    missingWage: result.missingWage,
    expensedHours: result.expensedHours > 0 ? `${result.expensedHours}h` : null,
    agencyLaborDerived,
  }, result.recurringTool.paid > 0 ? `${result.recurringTool.paid}円` : null, {
    hasContracts: result.agency !== null,
    missingMonths: [...new Set(result.agency?.contracts.flatMap((c) => c.missingActualMonths) ?? [])].sort().map((m) => monthLabel(m)),
  })) {
    if (r.kind === "section") rows.push([r.label]);
    else rows.push([r.label, r.note, yen(r.plan), yen(r.actual), r.diff]);
  }
  const cr = result.basis.companyRatio;
  if (cr?.decided) {
    rows.push(["会社の売上予算 × 比率で出した予算", "期初に今の人件費から決めた比率。売上予算 0 の会社は固定額（グループ本体の負担）", null, cr.total, null]);
    for (const l of cr.lines) {
      const name = companies.find((x) => x.id === l.companyId)?.name ?? String(l.companyId);
      rows.push(["", l.ratioPct !== null ? `${name}：売上予算 ${l.salesBudget} 円 × ${l.ratioPct}%` : `${name}：グループ本体の負担（固定額）`, null, l.amount, null]);
    }
  } else if (cr) {
    rows.push(["会社の売上予算 × 比率で出した予算", "比率が未確定（今の人件費から仮に出している）", null, null, null]);
  }
  const ratioShown = showGeneralRatio(result.basis.kind);
  if (ratioShown) {
    rows.push(["一般比率の予算", "売上予算 × 一般比率。予算の出し方が「今の人件費から」の期は比べる数字", null, result.basis.ratio.total, null]);
  }
  if (result.basis.labor && showLabor) {
    rows.push(["今の人件費から出した予算", `人件費（法定福利費込み）÷ ${result.basis.laborSharePct}%`, null, result.basis.labor.total, ratioShown ? result.basis.gapToRatio : null]);
  }
  rows.push(["未承認のログ", `${result.unapproved.hours}h（人件費に入っていない）`, null, showLabor ? result.unapproved.laborCost : null, null]);
  rows.push(["媒体費（預かり分）", "予算 / 支払済み / 約束済み / 使い残し", result.media.budget, result.media.paid, null]);
  rows.push(["", "約束済み・使い残し", null, result.media.committed, result.media.unused]);
  rows.push([]);
  const wv = walletView(result.wallet, showLabor);
  if (wv.kind === "full") {
    const w = wv.wallet;
    rows.push(["財布", "予算", "使った", "約束済み（人件費は見込み）", "使える残り"]);
    rows.push(["", w.budget, w.used, w.committed, w.remaining]);
  } else {
    rows.push(["財布", "予算", "使った時間（承認済み）", "未承認の時間", "使った・約束済み・残りの円は職制長・上長が見られます"]);
    rows.push(["", wv.budget, `${result.laborHours}h`, `${result.unapproved.hours}h`, null]);
  }
  rows.push([]);
  // 会社別の列も同じ判定（見られない列は出さない）
  const companyCols = (
    [
      ["budget", "予算"],
      ["internalSales", "社内売上"],
      ["agencySales", "代行売上"],
      ["laborCost", "人件費"],
      ["staffLaborCost", "社員以外の人件費"],
      ["internalOrders", "社内外注"],
      ["externalSpend", "社外支出"],
      ["expense", "使い道の計"],
      ["profit", "残り"],
    ] as const
  ).filter(([key]) => plKeyVisible(key, view));
  rows.push(["会社", ...companyCols.map(([, label]) => label)]);
  for (const c of result.byCompany) {
    const name = c.companyId === NO_COMPANY ? "会社なし" : (companies.find((x) => x.id === c.companyId)?.name ?? String(c.companyId));
    rows.push([name, ...companyCols.map(([key]) => c[key])]);
  }

  // 月別（職制 PL 雛形のスプレッドシートと同じ並び：項目 × 月ごとの計画・実績・前年 → 半期計 → 通期計）
  const monthly = await getShokuseiMonthly(ctx.shokusei.id, ctx.period, result);
  if (monthly) {
    const current = monthOf(todayIso());
    const groups: { label: string; plan: PlPlanResult | null; actual: PlResult | null; lastYear: PlResult | null }[] = [
      ...monthly.rows.map((r) => ({ label: monthLabel(r.month), plan: r.plan, actual: r.month > current ? null : r.actual, lastYear: r.lastYear })),
      { ...monthly.half, label: `${monthly.half.label}計` },
      ...(monthly.fullYear ? [{ ...monthly.fullYear, label: "通期計" }] : []),
    ];
    rows.push([]);
    rows.push(["月別（円）", ...groups.flatMap((g) => [`${g.label} 目標`, `${g.label} 実績`, `${g.label} 前年`])]);
    const order = ["budget", "internalSales", "agencySales", "income", "laborCost", "staffLaborCost", "internalOrders", "externalSpend", "expense", "profit"] as const;
    for (const key of order) {
      if (!plKeyVisible(key, view)) continue;
      const label = MONTHLY_ITEMS.find((i) => i.key === key)!.label;
      rows.push([label, ...groups.flatMap((g) => [g.plan?.[key] ?? null, g.actual?.[key] ?? null, g.lastYear?.[key] ?? null])]);
    }
  }
  return csvResponse(rows, `職制PL_${ctx.shokusei.name}_${ctx.period.code}.csv`);
}
