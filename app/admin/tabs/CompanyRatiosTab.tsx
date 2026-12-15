import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, Table, Td, Th } from "@/components/ui";
import { formatDateTime, formatManAuto, formatPct } from "@/lib/format";
import { summarizeCompanyRatios } from "@/lib/pl";
import { decideCompanyRatiosForPeriod } from "../actions";

/**
 * 会社 × 職制の比率（選んでいる期のもの）。予算の出し方が「今の人件費から」の期の予算 = 会社の売上予算 × 比率 ＋ 固定額。
 * 「今の人件費から比率を決める」で、その期の全職制（アーカイブ除く）の今の人件費からの予算を会社別に分け、
 * 売上予算で割って比率にする（売上予算 0 の会社は固定額＝グループ本体の負担）。数字はすべて lib/pl。
 */
export async function CompanyRatiosTab({ periodId, readOnly }: { periodId: number; readOnly: boolean }) {
  const [[period], shokusei, companies, budgets, cells, members] = await Promise.all([
    db.select().from(schema.periods).where(eq(schema.periods.id, periodId)),
    db
      .select({ id: schema.shokusei.id, name: schema.shokusei.name, archivedAt: schema.shokusei.archivedAt })
      .from(schema.shokusei)
      .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    db.select({ id: schema.companies.id, name: schema.companies.name }).from(schema.companies).orderBy(asc(schema.companies.sortOrder), asc(schema.companies.id)),
    db.select().from(schema.companyBudgets).where(eq(schema.companyBudgets.periodId, periodId)),
    db.select().from(schema.companyShokuseiRatios).where(eq(schema.companyShokuseiRatios.periodId, periodId)),
    db.select({ id: schema.members.id, name: schema.members.name }).from(schema.members),
  ]);
  if (!period) return <p className="text-muted">期が見つかりません。</p>;

  const salesBudgetByCompany = new Map(companies.map((c) => [c.id, budgets.find((b) => b.companyId === c.id)?.salesBudget ?? 0]));
  const rows = cells.map((c) => ({
    shokuseiId: c.shokuseiId,
    companyId: c.companyId,
    ratioPct: c.ratioPct === null ? null : Number(c.ratioPct),
    fixedAmount: c.fixedAmount,
  }));
  const summary = summarizeCompanyRatios({ cells: rows, salesBudgetByCompany });
  // 列：アーカイブしていない職制 ＋ 行が残っているアーカイブ済みの職制
  const columns = shokusei.filter((s) => s.archivedAt === null || rows.some((r) => r.shokuseiId === s.id));
  const companyRows = companies.filter((c) => summary.byCompany.some((x) => x.companyId === c.id));
  const latest = cells.reduce<(typeof cells)[number] | null>((a, b) => (a === null || b.decidedAt > a.decidedAt ? b : a), null);
  const decidedByName = latest?.decidedBy ? (members.find((m) => m.id === latest.decidedBy)?.name ?? "—") : "—";
  const isLabor = period.budgetBasis === "labor";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-4">
        {latest ? (
          <span className="text-sm text-muted">
            {formatDateTime(latest.decidedAt)} に {decidedByName} が決めた比率です。全職制の予算の合計 <span className="num">{formatManAuto(summary.total)}</span>
          </span>
        ) : (
          <Badge tone="warning">この期の比率はまだ決めていません</Badge>
        )}
        {readOnly || !isLabor ? null : (
          <ActionForm
            action={decideCompanyRatiosForPeriod}
            submitLabel="今の人件費から比率を決める"
            confirmMessage={`${period.label}の会社 × 職制の比率を、今の人件費から決め直します（今の比率は全部置き換わります）。よろしいですか？`}
          >
            <input type="hidden" name="periodId" value={periodId} />
          </ActionForm>
        )}
      </div>
      {isLabor ? null : (
        <p className="notice mb-0">この期の予算の出し方は「一般比率から」なので、この比率は予算に使いません。決めるときは「期」タブで「今の人件費から」に切り替えてください。</p>
      )}

      {companyRows.length === 0 ? null : (
        <Table
          dense
          head={
            <tr>
              <Th>会社</Th>
              <Th num>売上予算</Th>
              {columns.map((s) => (
                <Th key={s.id} num>
                  {s.name}
                </Th>
              ))}
              <Th num>会社の合計（%）</Th>
              <Th num>グループ本体の負担（固定額）</Th>
            </tr>
          }
        >
          {companyRows.map((c) => {
            const total = summary.byCompany.find((x) => x.companyId === c.id)!;
            return (
              <tr key={c.id}>
                <Td>{c.name}</Td>
                <Td num>{formatManAuto(total.salesBudget)}</Td>
                {columns.map((s) => {
                  const r = rows.find((x) => x.shokuseiId === s.id && x.companyId === c.id);
                  return (
                    <Td key={s.id} num>
                      {r === undefined ? "" : r.ratioPct !== null ? formatPct(r.ratioPct) : formatManAuto(r.fixedAmount!)}
                    </Td>
                  );
                })}
                <Td num>{total.salesBudget > 0 ? formatPct(total.ratioPctTotal) : ""}</Td>
                <Td num>{total.fixedTotal > 0 ? formatManAuto(total.fixedTotal) : ""}</Td>
              </tr>
            );
          })}
          <tr>
            <Td>
              <strong>職制の予算</strong>
            </Td>
            <Td />
            {columns.map((s) => {
              const t = summary.byShokusei.find((x) => x.shokuseiId === s.id);
              return (
                <Td key={s.id} num>
                  <strong>{t ? formatManAuto(t.total) : ""}</strong>
                </Td>
              );
            })}
            <Td />
            <Td />
          </tr>
        </Table>
      )}
      <p className="text-xs text-muted">
        比率 ＝ 今の人件費から出した職制の予算（給与・個人インフラ（手当・ツール）と法定福利費を足した人件費 ÷ 人件費の割合）のうちその会社の分（ログの時間の比、無ければ担当表の月数の比）÷ 会社の売上予算。
        職制の予算 ＝ Σ 会社の売上予算 × 比率 ＋ グループ本体の負担。比率は期の中で変えないので、会社の売上予算が変わればその分だけ予算が動き、人を増やしても予算は増えません。
        売上予算が 0 の会社（グループ本体など）は比率が出せないので、決めたときの額をそのまま固定額で持ちます。比率は小数 8 桁で保存し、ここでは 2 桁で表示します。
      </p>
    </div>
  );
}
