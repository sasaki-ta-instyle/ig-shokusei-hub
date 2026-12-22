/**
 * 全職制 PL の要約（pl.viewSummary＝全員）。予算・社内売上・利益・財布の残り・計画との差と、職制どうしの依頼の流れ（合計額）。
 * 頼む側が相手の余裕を見て選べるように、支える職制の仕事が売上として見えるように、全員に出す。
 * 明細（行ごと・会社別・約束済みの内訳）は /pl で、自職制の人だけ（pl.view）。
 * 人件費と、引き算で人件費が出る円（利益・財布の残り・計画との差・理想との差）は、cost.viewTotal（admin・自職制の chief/lead）の職制だけ。
 * ほかの職制は予算・社内売上・代行売上と承認済みの時間だけ（代行売上に給与の負担が入る職制は代行売上も「—」。判定は ../_lib/visibility.ts の summaryView）。依頼の流れは合意した額なので全員に出す。
 */
import { SHOW_GENERAL_RATIO } from "@/lib/general-ratio";
import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, eq, gte, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { ArrowRight, Wallet as WalletIcon } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { Badge, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { assertCan, can } from "@/lib/authz";
import { formatDiffMan, formatHours, formatManAuto } from "@/lib/format";
import { diff, planResult } from "@/lib/pl";
import { getShokuseiPl, loadAgencyLaborDerived, parentTasks, requesterShokuseiSql } from "@/lib/pl/queries";
import { requireActorPage } from "@/lib/session";
import { getPlanSnapshot } from "../_lib/context";
import { summaryView, type SummaryView } from "../_lib/visibility";
import { parseIdParam } from "@/app/ledger/_lib/context";

export const metadata: Metadata = { title: "全職制 PL（要約） | 職制ハブ" };

const man = formatManAuto;
/** 出さない円（null）は「—」。 */
const yenOrDash = (v: number | null) => (v === null ? <span className="text-muted">—</span> : man(v));

type Summary = {
  id: number;
  name: string;
  canDetail: boolean;
  missingSalary: boolean;
  missingWage: boolean;
  /** 見る人に出す数字だけ（出さない円は null。画面には生の値を渡さない）。 */
  view: SummaryView;
};

export default async function PlSummaryPage({ searchParams }: { searchParams: Promise<{ period?: string | string[] }> }) {
  const actor = await requireActorPage();
  assertCan(actor, "pl.viewSummary", null);
  const sp = await searchParams;

  const periods = await db.select().from(schema.periods).orderBy(asc(schema.periods.startDate));
  const pid = parseIdParam(sp.period);
  const period = typeof pid === "number" ? periods.find((p) => p.id === pid) : (periods.find((p) => p.isCurrent) ?? periods[periods.length - 1]);
  if (!period) return <EmptyState icon={<WalletIcon size={32} />} title="期がまだありません" />;

  const shokusei = await db
    .select({ id: schema.shokusei.id, name: schema.shokusei.name })
    .from(schema.shokusei)
    .where(isNull(schema.shokusei.archivedAt))
    .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id));

  // 予算を今の人件費から出す期で、一般比率を出す設定（lib/general-ratio.ts）のときだけ、一般比率の予算との差も並べる
  const laborBasis = period.budgetBasis === "labor" && SHOW_GENERAL_RATIO;
  const summaries: Summary[] = [];
  for (const s of shokusei) {
    const canDetail = can(actor, "pl.view", { shokuseiId: s.id });
    const showLabor = can(actor, "cost.viewTotal", { shokuseiId: s.id, ownerMemberId: null });
    const [r, plan, agencyLaborDerived] = await Promise.all([getShokuseiPl(s.id, period.id), getPlanSnapshot(s.id, period.id), loadAgencyLaborDerived(s.id)]);
    const planProfit = plan?.snapshot ? planResult(plan.snapshot).profit : null;
    summaries.push({
      id: s.id,
      name: s.name,
      canDetail,
      missingSalary: r.basis.missingSalary,
      missingWage: r.missingWage,
      view: summaryView(
        {
          budget: r.actual.budget,
          idealBudget: r.basis.ratio.total,
          gapToRatio: r.basis.gapToRatio,
          shortOfLabor: r.basis.shortOfLabor,
          internalSales: r.actual.internalSales,
          agencySales: r.actual.agencySales,
          laborCost: r.actual.laborCost,
          laborHours: r.laborHours,
          profit: r.actual.profit,
          remaining: r.wallet.remaining,
          planDiff: diff(r.actual.profit, planProfit),
        },
        { showLabor, agencyLaborDerived },
      ),
    });
  }

  // 職制どうしの依頼の流れ：依頼元 → 受け手ごとの合計（検収済みはこの期に検収したもの、約束済みは未検収で中止していないもの）
  const orders = await db
    .select({
      requester: requesterShokuseiSql,
      receiver: schema.tasks.receiverShokuseiId,
      amount: schema.tasks.orderAmount,
      acceptedAt: schema.tasks.acceptedAt,
    })
    .from(schema.tasks)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.tasks.projectId))
    .leftJoin(parentTasks, eq(parentTasks.id, schema.tasks.parentTaskId))
    .where(
      and(
        isNotNull(schema.tasks.receiverShokuseiId),
        sql`${schema.tasks.receiverShokuseiId} <> ${requesterShokuseiSql}`,
        or(
          and(gte(schema.tasks.acceptedAt, period.startDate), lte(schema.tasks.acceptedAt, period.endDate)),
          and(isNull(schema.tasks.acceptedAt), ne(schema.tasks.status, "canceled")),
        ),
      ),
    );
  const flowMap = new Map<string, { requester: number; receiver: number; accepted: number; committed: number; count: number }>();
  for (const o of orders) {
    if (o.receiver === null) continue;
    const key = `${o.requester}>${o.receiver}`;
    const f = flowMap.get(key) ?? { requester: o.requester, receiver: o.receiver, accepted: 0, committed: 0, count: 0 };
    if (o.acceptedAt) f.accepted += o.amount ?? 0;
    else f.committed += o.amount ?? 0;
    f.count += 1;
    flowMap.set(key, f);
  }
  const nameOf = (id: number) => shokusei.find((s) => s.id === id)?.name ?? "（アーカイブした職制）";
  const flows = [...flowMap.values()].sort((a, b) => b.accepted + b.committed - (a.accepted + a.committed));
  const q = (over: { period?: number }) => `?period=${over.period ?? period.id}`;

  return (
    <>
      <PageHeader
        eyebrow="PL"
        title="全職制 PL（要約）"
        description="どの職制がどれだけ予算と社内売上を持ち、どれだけ余裕があるか。頼む先を選ぶときに使います。明細は自分の職制の PL で見られます。"
        actions={<Badge tone="warning">数字は仮</Badge>}
      />

      <div className="mb-8">
        <nav className="tabs" aria-label="期">
          {periods.map((p) => (
            <Link key={p.id} href={`/pl/all${q({ period: p.id })}`} className="tab" role="tab" aria-selected={p.id === period.id}>
              {p.label}
            </Link>
          ))}
        </nav>
      </div>

      <section className="mb-12">
        <div className="mb-4 flex flex-wrap items-baseline gap-3">
          <h3>職制ごとの要約</h3>
          {summaries.some((x) => x.view.laborCost === null) ? (
            <span className="text-sm text-muted">「—」は人件費を含む円（代行売上は給与の負担を含むもの）です。その職制の職制長・上長が見られます</span>
          ) : null}
        </div>
        <Table
          head={
            <tr>
              <Th>職制</Th>
              <Th num>予算</Th>
              {laborBasis ? <Th num>一般比率の予算との差</Th> : null}
              <Th num>社内売上</Th>
              <Th num>代行売上</Th>
              <Th num>人件費</Th>
              <Th num>利益</Th>
              <Th num>財布の残り</Th>
              <Th num>目標との差（利益）</Th>
              <Th />
            </tr>
          }
        >
          {summaries.map(({ view: v, ...s }) => (
            <tr key={s.id}>
              <Td className="font-medium">{s.name}</Td>
              <Td num>
                {s.missingSalary ? <span className="text-warning">報酬が未登録</span> : man(v.budget)}
                {v.isShortOfLabor ? (
                  <span className="block text-xs text-error">{v.shortOfLabor !== null ? `人件費より ${man(v.shortOfLabor)} 少ない` : "人件費より少ない"}</span>
                ) : null}
              </Td>
              {laborBasis ? (
                <Td num className="text-muted">
                  {man(v.idealBudget)}{v.gapToRatio === null ? "" : `・${formatDiffMan(v.gapToRatio)}`}
                </Td>
              ) : null}
              <Td num>{man(v.internalSales)}</Td>
              <Td num>{yenOrDash(v.agencySales)}</Td>
              <Td num>
                {v.laborCost !== null ? man(v.laborCost) : formatHours(v.laborHours)}
                {v.laborCost !== null && s.missingWage ? <span className="block text-xs text-error">時給なしあり</span> : null}
                {v.laborCost === null ? <span className="block text-xs text-muted">承認済みの時間</span> : null}
              </Td>
              <Td num className={v.profit !== null && v.profit < 0 ? "text-error" : ""}>{yenOrDash(v.profit)}</Td>
              <Td num className={v.remaining !== null && v.remaining < 0 ? "text-error" : ""}>{yenOrDash(v.remaining)}</Td>
              <Td num>
                {v.laborCost === null ? <span className="text-muted">—</span> : v.planDiff === null ? <span className="text-muted">目標なし</span> : formatDiffMan(v.planDiff)}
              </Td>
              <Td>
                {s.canDetail ? (
                  <Link href={`/pl?shokusei=${s.id}&period=${period.id}`} className="btn btn-ghost btn-sm">
                    明細
                  </Link>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      </section>

      <section className="mb-12">
        <div className="mb-4 flex items-baseline gap-3">
          <h3>職制どうしの依頼の流れ</h3>
          <span className="text-sm text-muted">社内外注の合計額。検収済みはこの期に検収したもの、約束済みはまだ検収していないもの</span>
        </div>
        {flows.length === 0 ? (
          <p className="text-sm text-muted">この期の職制どうしの依頼はまだありません</p>
        ) : (
          <Table
            head={
              <tr>
                <Th>依頼元 → 受け手</Th>
                <Th num>件数</Th>
                <Th num>検収済み</Th>
                <Th num>約束済み</Th>
              </tr>
            }
          >
            {flows.map((f) => (
              <tr key={`${f.requester}>${f.receiver}`}>
                <Td>
                  <span className="inline-flex items-center gap-2">
                    {nameOf(f.requester)}
                    <ArrowRight size={16} className="text-muted" />
                    {nameOf(f.receiver)}
                  </span>
                </Td>
                <Td num>{f.count}</Td>
                <Td num>{man(f.accepted)}</Td>
                <Td num>{man(f.committed)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </>
  );
}
