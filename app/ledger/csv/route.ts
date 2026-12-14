/**
 * 業務台帳の CSV（UTF-8 BOM 付き）。GET /ledger/csv?period=&member=
 * 未ログイン 401 / 権限外のメンバー 403 / 不正な指定 400。権限は /ledger と同じ（ledger.view）。
 * コスト（円）の列は本人と管理者だけ（cost.viewByMember）。ほかの人には列ごと出さない。
 */
import { csvResponse, type CsvCell } from "@/lib/csv";
import { getMemberLedger } from "@/lib/pl/queries";
import { requireActor } from "@/lib/session";
import { can } from "@/lib/authz";
import { BadParam, resolveLedgerContext } from "../_lib/context";
import { JUDGEMENT_LABEL } from "@/lib/status";

export async function GET(req: Request) {
  const actor = await requireActor();
  const url = new URL(req.url);
  let ctx;
  try {
    ctx = await resolveLedgerContext(actor, { period: url.searchParams.get("period"), member: url.searchParams.get("member") });
  } catch (err) {
    if (err instanceof BadParam) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
  if (!ctx) return Response.json({ error: "期がありません" }, { status: 404 });
  const { ledger } = await getMemberLedger(ctx.target.id, ctx.period.id);
  const showYen = can(actor, "cost.viewByMember", { memberId: ctx.target.id });
  const COST_COL = 12; // 「コスト（円）」の列（0 始まり）

  const rows: CsvCell[][] = [
    ["クライアント", "仕事", "KGI", "KGI の結果", "タスク", "KPI", "締め切り", "完了日", "時間（承認済み）", "うち残業", "未承認の時間", "見込み時間", "コスト（円）", "判定", "判定の理由"],
  ];
  for (const c of ledger.clients) {
    for (const g of c.projects) {
      for (const r of g.rows) {
        const p = g.project;
        if (r.kind === "misc") {
          rows.push([c.name, p?.name ?? "仕事なし", p?.kgi, p?.kgiResult, "定例・2 時間未満の作業", null, null, null, r.hours, r.overtimeHours, r.unapprovedHours, null, r.cost, null, null]);
        } else {
          rows.push([
            c.name, p?.name, p?.kgi, p?.kgiResult, r.task.title, r.task.kpi, r.task.dueDate, r.task.completedAt,
            r.hours, r.overtimeHours, r.unapprovedHours, r.task.estimatedHours, r.cost,
            r.task.judgement ? JUDGEMENT_LABEL[r.task.judgement] : null, r.task.judgementReason,
          ]);
        }
      }
    }
    const s = c.subtotal;
    rows.push([`${c.name} 小計`, `仕事 ${s.projectCount} 件`, null, null, `KPI 達成 ${s.kpi.achieved}/${s.kpi.judged}`, null, `守れた ${s.deadline.kept}/${s.deadline.due}`, null, s.hours, s.overtimeHours, s.unapprovedHours, s.estimatedHours, s.cost, null, null]);
  }
  for (const o of ledger.outside) {
    rows.push([`${o.name} 職制の中`, "教育・職制の定例など", null, null, null, null, null, null, o.hours, o.overtimeHours, o.unapprovedHours, null, o.cost, null, null]);
  }
  const t = ledger.total;
  rows.push([
    "半期の合計", `クライアント ${t.clientCount} 社・仕事 ${t.projectCount} 件`, null, null,
    `${t.taskCount} タスク（KPI 達成 ${t.kpi.achieved}/${t.kpi.judged}）`, null, `守れた ${t.deadline.kept}/${t.deadline.due}`, null,
    t.hours, t.overtimeHours, t.unapprovedHours, t.estimatedHours, t.cost, null, null,
  ]);
  // 円を見られない人にはコストの列を取り除く（空欄ではなく列ごと）
  const out = showYen ? rows : rows.map((row) => row.filter((_, i) => i !== COST_COL));
  return csvResponse(out, `業務台帳_${ctx.target.name}_${ctx.period.code}.csv`);
}
