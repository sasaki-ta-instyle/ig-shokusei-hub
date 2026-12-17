/**
 * 目標シートの一覧（上長会）の CSV（UTF-8 BOM 付き）。GET /goals/csv?period=<code>（無ければ今の期）。
 * 出す範囲（GOAL_AUDIENCE）の外は 404、AUTH_MODE=open・goal.exportCsv が無い人（管理者として見ている管理者とオーナー以外）は 403、
 * 知らない期は 400。行と列は画面の一覧と同じ（lib/goals/data.ts の loadGoalOverview）で、円は行ごとに報酬を見られるときだけ。
 */
import { notFound, forbidden } from "next/navigation";
import { csvResponse, type CsvCell } from "@/lib/csv";
import { formatDateTime } from "@/lib/format";
import { requireActor } from "@/lib/session";
import { canExportGoalCsv, goalPageOpen } from "@/lib/goals/access";
import { loadGoalOverview, resolveGoalPeriod } from "@/lib/goals/data";
import { GOAL_OVERVIEW_CSV_HEADER, goalOverviewCsvRow } from "@/lib/goals/overview";

export async function GET(req: Request) {
  const actor = await requireActor();
  if (!goalPageOpen(actor)) notFound();
  if (!canExportGoalCsv(actor)) forbidden();
  const url = new URL(req.url);
  const raw = url.searchParams.getAll("period");
  const { choice } = await resolveGoalPeriod(raw.length === 0 ? null : raw.length === 1 ? raw[0] : raw);
  if (choice.kind === "invalid") return Response.json({ error: "期の指定が正しくありません" }, { status: 400 });
  if (choice.kind === "none") return Response.json({ error: "今の期が決まっていません" }, { status: 404 });
  const rows = await loadGoalOverview(actor, choice.period);
  const out: CsvCell[][] = [[...GOAL_OVERVIEW_CSV_HEADER], ...rows.map((r) => goalOverviewCsvRow(r, formatDateTime))];
  return csvResponse(out, `目標シート_${choice.period.code}.csv`);
}
