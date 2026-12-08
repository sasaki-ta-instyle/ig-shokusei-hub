/**
 * 職制 PL の CSV（UTF-8 BOM 付き。金額は円）。GET /pl/csv?shokusei=&period=
 * 未ログイン 401 / 権限外（他職制）403 / 不正な指定 400。
 */
import { csvResponse, type CsvCell } from "@/lib/csv";
import { monthLabel, monthOf, NO_COMPANY, type PlResult } from "@/lib/pl";
import { getShokuseiMonthly, getShokuseiPl } from "@/lib/pl/queries";
import { todayIso } from "@/lib/dates";
import { MONTHLY_ITEMS } from "../_components/MonthlyPl";
import { requireActor } from "@/lib/session";
import { db, schema } from "@/db/client";
import { BadParam, getPlanSnapshot, resolvePlContext } from "../_lib/context";
import { plRows } from "../_lib/rows";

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
  const [result, plan, companies] = await Promise.all([
    getShokuseiPl(ctx.shokusei.id, ctx.period.id),
    getPlanSnapshot(ctx.shokusei.id, ctx.period.id),
    db.select({ id: schema.companies.id, name: schema.companies.name }).from(schema.companies),
  ]);
  const yen = (v: number | "unset" | null): CsvCell => (v === "unset" ? "未設定" : v);

  const rows: CsvCell[][] = [["項目", "中身", "期初（計画）（円）", "実績（円）", "差（円）"]];
  for (const r of plRows(result.actual, plan?.snapshot ?? null, null, result.basis)) {
    if (r.kind === "section") rows.push([r.label]);
    else rows.push([r.label, r.note, yen(r.plan), yen(r.actual), r.diff]);
  }
  rows.push(["一般比率の予算（理想）", "売上予算 × 一般比率。予算の出し方が「今の人件費から」の期は比べる数字", null, result.basis.ratio.total, null]);
  if (result.basis.labor) {
    rows.push(["今の人件費から出した予算", `人件費（法定福利費込み）÷ ${result.basis.laborSharePct}%`, null, result.basis.labor.total, result.basis.gapToRatio]);
  }
  rows.push(["未承認のログ", `${result.unapproved.hours}h（人件費に入っていない）`, null, result.unapproved.laborCost, null]);
  rows.push(["媒体費（預かり分）", "予算 / 支払済み / 約束済み / 使い残し", result.media.budget, result.media.paid, null]);
  rows.push(["", "約束済み・使い残し", null, result.media.committed, result.media.unused]);
  rows.push([]);
  rows.push(["財布", "予算", "使った", "約束済み（人件費は見込み）", "使える残り"]);
  const w = result.wallet;
  rows.push(["", w.budget, w.used, w.committed, w.remaining]);
  rows.push([]);
  rows.push(["会社", "予算", "社内売上", "人件費", "社内外注", "社外支出", "使い道の計", "残り"]);
  for (const c of result.byCompany) {
    const name = c.companyId === NO_COMPANY ? "会社なし" : (companies.find((x) => x.id === c.companyId)?.name ?? String(c.companyId));
    rows.push([name, c.budget, c.internalSales, c.laborCost, c.internalOrders, c.externalSpend, c.expense, c.profit]);
  }

  // 月別（職制 PL 雛形のスプレッドシートと同じ並び：項目 × 月ごとの計画・実績・前年 → 半期計 → 通期計）
  const monthly = await getShokuseiMonthly(ctx.shokusei.id, ctx.period, result);
  if (monthly) {
    const current = monthOf(todayIso());
    const groups: { label: string; plan: PlResult | null; actual: PlResult | null; lastYear: PlResult | null }[] = [
      ...monthly.rows.map((r) => ({ label: monthLabel(r.month), plan: r.plan, actual: r.month > current ? null : r.actual, lastYear: r.lastYear })),
      { ...monthly.half, label: `${monthly.half.label}計` },
      ...(monthly.fullYear ? [{ ...monthly.fullYear, label: "通期計" }] : []),
    ];
    rows.push([]);
    rows.push(["月別（円）", ...groups.flatMap((g) => [`${g.label} 計画`, `${g.label} 実績`, `${g.label} 前年`])]);
    const order = ["budget", "internalSales", "income", "laborCost", "internalOrders", "externalSpend", "expense", "profit"] as const;
    for (const key of order) {
      const label = MONTHLY_ITEMS.find((i) => i.key === key)!.label;
      rows.push([label, ...groups.flatMap((g) => [g.plan?.[key] ?? null, g.actual?.[key] ?? null, g.lastYear?.[key] ?? null])]);
    }
  }
  return csvResponse(rows, `職制PL_${ctx.shokusei.name}_${ctx.period.code}.csv`);
}
