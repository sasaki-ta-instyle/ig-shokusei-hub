/**
 * 職制 PL（spec §5 `/pl`・design.md §4-5 / §4-6 / §16-1）。
 * 項目・中身・期初（目標）・実績・差、社内オーダーの明細（社内売上・社内外注がどの案件の依頼か）、会社別内訳、財布 4 項目、別枠の媒体費、社外支出。
 * 見られるのは pl.view（admin は全職制、ほかは自職制）。職制に属していない人は全職制の要約（/pl/all）へ。
 * 計画の確定と社外支出の登録は admin と自職制の chief だけ。
 * 人件費・社員以外の人件費の円と、引き算で人件費が出る円（支出の計・利益・社内外注・社外支出・財布の使った/約束済み/残り・会社別の使い道）は cost.viewTotal（admin・自職制の chief/lead）だけ。
 * ほかの人には収入側の円（予算・社内売上・代行売上）と時間を出す。代行売上に給与の負担が入る職制では、代行売上と収入の計も cost.viewTotal の人だけ。どれを伏せるかは _lib/visibility.ts。社内オーダーの明細と社外支出の明細は合意・支払の額なので全員に出す
 * （社外支出の明細のうち、社員以外の人件費に入る種類「派遣・業務委託・アルバイト・社長」の行は cost.viewTotal がある人だけ）。
 * 数字はすべて lib/pl（実績は承認済みのログだけ）。画面は表示するだけ。
 */
import { showGeneralRatio } from "@/lib/general-ratio";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { DownloadSimple, Wallet as WalletIcon } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { can } from "@/lib/authz";
import { withBasePath } from "@/lib/base-path";
import { formatDate, formatDateTime, formatDiffMan, formatHours, formatManAuto, formatPct, formatYen } from "@/lib/format";
import { diff, laborBreakdown, monthLabel, monthOf, NO_COMPANY, periodMonths, perHeadItemsOn, planPl, shokuseiToolMonthly } from "@/lib/pl";
import { getOrderLines, getShokuseiMonthly, getShokuseiPl, loadAgencyLaborDerived, loadShokuseiTools } from "@/lib/pl/queries";
import { AGENCY_BASIS_LABEL } from "@/app/p/_lib/agency-input";
import { loadProject, refOf } from "@/app/p/_lib/data";
import { todayIso, DATE_INPUT_MAX } from "@/lib/dates";
import { MonthlyPl, parseMonthlyItem } from "./_components/MonthlyPl";
import { requireActorPage } from "@/lib/session";
import { ToolNameAmountFields } from "@/components/tools/ToolNameAmountFields";
import { WalletBar } from "@/components/stage3/WalletBar";
import { BadParam, getPlanSnapshot, resolvePlContext } from "./_lib/context";
import { EXPENSE_KIND_LABEL, EXPENSE_KINDS, EXPENSE_STATUS_LABEL, EXPENSE_STATUSES } from "./_lib/labels";
import { plRows, type PlRowValue } from "./_lib/rows";
import { Group } from "@/components/motion/Group";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";
import { agencyContractAmountVisible, expenseDetailVisible, plKeyVisible, walletView, type PlAmountView } from "./_lib/visibility";
import { addShokuseiTool, confirmPlan, createExpense, deleteShokuseiTool } from "./actions";

export const metadata: Metadata = { title: "職制 PL | 職制ハブ" };

const man = formatManAuto;
const cell = (v: PlRowValue | null) => (v === null ? "" : v === "unset" ? "未設定" : v === "hidden" || v === "none" ? "—" : man(v));

export default async function PlPage({
  searchParams,
}: {
  searchParams: Promise<{ shokusei?: string | string[]; period?: string | string[]; m?: string | string[] }>;
}) {
  const actor = await requireActorPage();
  const sp = await searchParams;
  let ctx;
  try {
    ctx = await resolvePlContext(actor, { ...sp, redirectIfNone: true });
  } catch (err) {
    if (err instanceof BadParam) return <EmptyState icon={<WalletIcon size={32} />} title={err.message} />;
    throw err;
  }
  if (!ctx) return <EmptyState icon={<WalletIcon size={32} />} title="期がまだありません" />;
  const { period, periods, shokuseiList, shokusei } = ctx;
  const q = (over: { shokusei?: number; period?: number }) =>
    `?shokusei=${over.shokusei ?? shokusei.id}&period=${over.period ?? period.id}`;

  const [result, agencyLaborDerived] = await Promise.all([getShokuseiPl(shokusei.id, period.id), loadAgencyLaborDerived(shokusei.id)]);
  const showLabor = can(actor, "cost.viewTotal", { shokuseiId: shokusei.id, ownerMemberId: null });
  const view: PlAmountView = { showLabor, agencyLaborDerived };
  const monthlyItem = parseMonthlyItem(sp.m, view);
  const [plan, companies, expenseRows, projects, members, monthly, orderLines, shokuseiNames] = await Promise.all([
    getPlanSnapshot(shokusei.id, period.id),
    db.select({ id: schema.companies.id, name: schema.companies.name, archivedAt: schema.companies.archivedAt }).from(schema.companies).orderBy(asc(schema.companies.sortOrder)),
    db
      .select()
      .from(schema.expenses)
      .where(and(eq(schema.expenses.shokuseiId, shokusei.id), eq(schema.expenses.periodId, period.id)))
      .orderBy(desc(schema.expenses.spentOn), desc(schema.expenses.id)),
    db
      .select({ id: schema.projects.id, name: schema.projects.name, companyId: schema.projects.companyId })
      .from(schema.projects)
      .where(and(eq(schema.projects.shokuseiId, shokusei.id), isNull(schema.projects.archivedAt)))
      .orderBy(asc(schema.projects.sortOrder)),
    db.select({ id: schema.members.id, name: schema.members.name }).from(schema.members),
    getShokuseiMonthly(shokusei.id, period, result),
    getOrderLines(shokusei.id, period.id),
    db.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei),
  ]);
  // 明細の案件名は見られるものだけ出す（他職制の非公開プロジェクトの名前を PL から漏らさない）
  const visibleProjectIds = new Set<number>();
  const visibleProjectNames = new Map<number, string>();
  const agencyContracts = result.agency?.contracts ?? [];
  for (const pid of new Set([...orderLines.map((o) => o.projectId), ...agencyContracts.map((c) => c.projectId)])) {
    const p = await loadProject(pid);
    if (p && can(actor, "project.view", refOf(p))) {
      visibleProjectIds.add(pid);
      visibleProjectNames.set(pid, p.name);
    }
  }
  const shokuseiName = (id: number) => shokuseiNames.find((x) => x.id === id)?.name ?? "—";
  const received = orderLines.filter((o) => o.receiverShokuseiId === shokusei.id);
  const ordered = orderLines.filter((o) => o.requesterShokuseiId === shokusei.id);
  const companyName = (id: number | typeof NO_COMPANY | null) =>
    id === null || id === NO_COMPANY ? "会社なし" : (companies.find((c) => c.id === id)?.name ?? `会社 ${id}`);

  const snapshot = plan?.snapshot ?? null;
  // 代行：売上の実績が未入力の終わった月（どの契約の分もまとめて）
  const agencyMissingMonths = [...new Set(agencyContracts.flatMap((c) => c.missingActualMonths))].sort();
  const canManageAgency = can(actor, "agency.manage", { shokuseiId: shokusei.id });
  const rows = plRows(
    result.actual,
    snapshot,
    result.unapproved.hours > 0 ? { hours: formatHours(result.unapproved.hours), cost: showLabor ? man(result.unapproved.laborCost) : null } : null,
    result.basis,
    {
      show: showLabor,
      hours: formatHours(result.laborHours),
      missingWage: result.missingWage,
      expensedHours: result.expensedHours > 0 ? formatHours(result.expensedHours) : null,
      agencyLaborDerived,
    },
    result.recurringTool.paid > 0 ? man(result.recurringTool.paid) : null,
    { hasContracts: result.agency !== null, missingMonths: agencyMissingMonths.map(monthLabel) },
    result.staffPay.paid > 0 ? man(result.staffPay.paid) : null,
  );
  // 社員以外の期間なのに時給・月額が無い人（その分は社員以外の人件費に入っていない）。円を見られる人にだけ出す
  const missingStaffPayNames =
    showLabor && result.missingStaffPayMemberIds.length > 0
      ? (
          await db
            .select({ name: schema.members.name })
            .from(schema.members)
            .where(inArray(schema.members.id, [...result.missingStaffPayMemberIds]))
            .orderBy(asc(schema.members.sortOrder), asc(schema.members.id))
        ).map((m) => m.name)
      : [];
  const basis = result.basis;
  // 給与の内訳（給与・法定福利費）は管理者だけ。職制長などには人件費（込み）までを出す
  const showSalary = can(actor, "master.edit", null);
  const wv = walletView(result.wallet, showLabor);
  const canConfirm = can(actor, "pl.confirmPlan", { shokuseiId: shokusei.id });
  const canAddExpense = can(actor, "expense.create", { shokuseiId: shokusei.id });
  // 会社別の列（円）。cost.viewTotal なしは収入側だけ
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
  const planByCompany = new Map((snapshot?.byCompany ?? []).map((c) => [c.companyId, planPl(c.lines)]));
  // 社外支出の明細：社員以外の人件費に入る行（派遣・業務委託・アルバイト・社長）は cost.viewTotal がある人だけ
  const shownExpenses = expenseRows.filter((e) => expenseDetailVisible(e.kind, showLabor));
  const hiddenExpenseCount = expenseRows.length - shownExpenses.length;

  return (
    <>
      <PageHeader
        eyebrow="PL"
        title={`${shokusei.name} 職制 PL`}
        description="予算・社内売上・代行売上から、人件費・社員以外の人件費・社内外注・社外支出を引いた職制の利益です。実績は承認済みのログだけで数えます。"
        actions={
          <>
            <Badge tone="warning">数字は仮</Badge>
            <Link href={`/pl/all?period=${period.id}`} className="btn btn-ghost btn-sm">
              全職制の要約
            </Link>
            <a href={withBasePath(`/pl/csv${q({})}`)} className="btn btn-secondary btn-sm" download>
              <DownloadSimple size={16} />
              CSV
            </a>
          </>
        }
      />

      <div className="mb-8 flex flex-wrap items-center gap-4">
        {shokuseiList.length > 1 ? (
          <nav className="tabs flex-wrap" aria-label="職制">
            {shokuseiList.map((s) => (
              <Link key={s.id} href={`/pl${q({ shokusei: s.id })}`} className="tab" role="tab" aria-selected={s.id === shokusei.id}>
                {s.name}
              </Link>
            ))}
          </nav>
        ) : null}
        <nav className="tabs" aria-label="期">
          {periods.map((p) => (
            <Link key={p.id} href={`/pl${q({ period: p.id })}`} className="tab" role="tab" aria-selected={p.id === period.id}>
              {p.label}
            </Link>
          ))}
        </nav>
      </div>

      {/* ── 財布 ── */}
      <section className="mb-12">
        <div className="mb-4 flex items-baseline gap-3">
          <h3>財布</h3>
          <span className="text-sm text-muted">使える残り = 予算 − 使った − 約束済み</span>
        </div>
        {wv.kind === "full" ? (
          <>
            {/* 財布の 4 枚は左から順に出し、「使える残り」は数字が増える（ig-motion の group・count） */}
            <Group className="grid grid-cols-4 gap-3" itemClassName="grid">
              <WalletTile label="予算" value={wv.wallet.budget} lines={[["期初に固定した額", null]]} />
              <WalletTile
                label="使った"
                value={wv.wallet.used}
                lines={[
                  [`人件費（承認済み ${formatHours(result.laborHours)}）`, wv.wallet.usedBreakdown.labor],
                  ["社員以外の人件費（支払済み）", wv.wallet.usedBreakdown.staff],
                  ["社内外注（検収済み）", wv.wallet.usedBreakdown.orders],
                  ["社外支出（支払済み）", wv.wallet.usedBreakdown.external],
                ]}
              />
              <WalletTile
                label="約束済み"
                value={wv.wallet.committed}
                lines={[
                  ["人件費（見込み：直近 4 週の平均コスト × 残り週）", wv.wallet.committedBreakdown.labor],
                  ["社員以外の人件費（予定・発注済み）", wv.wallet.committedBreakdown.staff],
                  ["社内外注（発注済み・未検収）", wv.wallet.committedBreakdown.orders],
                  ["社外支出（予定・発注済み）", wv.wallet.committedBreakdown.external],
                ]}
              />
              <WalletTile label="使える残り" value={wv.wallet.remaining} emphasis count lines={[["この中なら新しい使い道を足しても赤字にならない", null]]} />
            </Group>
            <div className="mt-4">
              <WalletBar wallet={wv.wallet} />
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3">
              <WalletTile label="予算" value={wv.budget} lines={[["期初に固定した額", null]]} />
              <WalletTile label="使った時間（承認済み）" value={null} text={formatHours(result.laborHours)} lines={[["この職制として書かれたログの時間", null]]} />
              <WalletTile label="未承認の時間" value={null} text={formatHours(result.unapproved.hours)} lines={[["承認されると「使った時間」に入る", null]]} />
            </div>
            <p className="mt-3 text-xs text-muted">使った・約束済み・使える残りの円は人件費を含むため、職制長・上長が見られます。</p>
          </>
        )}
        {result.unapproved.hours > 0 ? (
          <p className="mt-3 text-xs text-warning">
            未承認のログ {formatHours(result.unapproved.hours)}{showLabor ? `（${man(result.unapproved.laborCost)}）` : ""}は、承認されるまで「使った」に入っていません。
          </p>
        ) : null}
        {result.expensedHours > 0 ? (
          <p className="mt-3 text-xs text-muted">
            使った時間のうち {formatHours(result.expensedHours)} は社長・社員以外（アルバイト・派遣・業務委託）の時間です。社員以外の人件費で持つので、人件費の円には入りません。
          </p>
        ) : null}
        {missingStaffPayNames.length > 0 ? (
          <p className="mt-3 text-xs text-error">
            社員以外（アルバイト・派遣・業務委託）なのに時給・月額が入っていない人がいて、その分は社員以外の人件費に入っていません：{missingStaffPayNames.join("、")}。入退社の社員のページで時給か月額を入れてください。
          </p>
        ) : null}
        {result.missingWage || result.unapproved.missingWage ? (
          <p className="mt-3 text-xs text-error">
            時給なし（報酬が未登録など）の人のログがあり、その分は人件費の円に入っていません（時間には入っています）。人のページか メンバー台帳の CSV で月収を入れてください。
          </p>
        ) : null}
      </section>

      {/* ── 予算の出し方（design.md §4-8 の仮説） ── */}
      <section className="mb-12">
        <div className="mb-4 flex flex-wrap items-baseline gap-3">
          <h3>予算の出し方</h3>
          <Badge tone="warning">仮説</Badge>
          <span className="text-sm text-muted">
            {basis.kind === "labor"
              ? showGeneralRatio(basis.kind)
                ? "この期は会社の売上予算 × 比率（期初に今の人件費から決めた）で予算を出します。今の人件費から出した額と一般比率の予算は比べる数字として並べます"
                : "この期は会社の売上予算 × 比率（期初に今の人件費から決めた）で予算を出します。今の人件費から出した額は比べる数字として並べます"
              : "この期は一般比率で予算を出しています。今の人件費から出した場合の額を比べて見られます"}
          </span>
        </div>
        {basis.missingSalary ? (
          <p className="notice notice-error mb-3">
            この期は予算を今の人件費から出す設定ですが、この職制のメンバー（主な職制がこの職制の人）に報酬が 1 件も登録されていません（予算は 0 で表示）。人のページか メンバー台帳の CSV で月収を入れてください。
          </p>
        ) : null}
        {basis.shortOfLabor ? (
          <p className="notice notice-error mb-3">
            予算が人件費（法定福利費込み）を{showLabor ? ` ${man(basis.shortOfLabor)} ` : ""}下回っています。予算は最低でも人件費を持つ必要があります。
          </p>
        ) : null}
        <div className={`grid gap-3 ${showGeneralRatio(basis.kind) ? "grid-cols-3" : basis.companyRatio?.decided ? "grid-cols-2" : "grid-cols-1 max-w-md"}`}>
          {basis.companyRatio?.decided ? (
            <WalletTile
              label="会社の売上予算 × 比率（使っている予算）"
              value={basis.companyRatio.total}
              lines={[
                ...basis.companyRatio.lines.map(
                  (l) =>
                    [
                      l.ratioPct !== null
                        ? `${companyName(l.companyId)}（売上予算 ${man(l.salesBudget)} × ${formatPct(l.ratioPct)}）`
                        : `${companyName(l.companyId)}（グループ本体の負担・固定額）`,
                      l.amount,
                    ] as [string, number | null],
                ),
                [`比率は ${formatDateTime(basis.companyRatio.decidedAt)} に今の人件費から決めた`, null],
              ]}
              emphasis
            />
          ) : null}
          <WalletTile
            label={
              basis.kind === "labor"
                ? basis.companyRatio?.decided
                  ? "今の人件費から（比べる数字）"
                  : "今の人件費から（使っている予算）"
                : "今の人件費から（比べる数字）"
            }
            value={showLabor ? (basis.labor?.total ?? null) : null}
            lines={
              basis.labor
                ? ([
                    ...(showSalary
                      ? (() => {
                          const b = laborBreakdown(basis.labor);
                          return [
                            ["給与の合計（メンバーの月収から自動・6 か月）", b.salary],
                            ["家賃補助・交通費", b.allowance],
                            [`法定福利費（給与・家賃補助・交通費の ${basis.welfarePct}%）`, b.welfare],
                            ["確定拠出・1 人あたりの費用（法定福利費なし）", b.unwelfared],
                          ] as [string, number][];
                        })()
                      : []),
                    ...(showLabor ? ([["人件費（法定福利費込み）", basis.labor.laborWithWelfare]] as [string, number][]) : []),
                    [`÷ 人件費の割合 ${basis.laborSharePct}%`, null],
                    ...(showLabor ? [] : ([["円は人件費から出るため、職制長・上長が見られます", null]] as [string, null][])),
                  ] as [string, number | null][])
                : [["メンバーの報酬が未登録", null]]
            }
            emphasis={basis.kind === "labor" && !basis.companyRatio?.decided}
          />
          {showGeneralRatio(basis.kind) ? (
          <>
          <WalletTile
            label={basis.kind === "ratio" ? "一般比率から（使っている予算）" : "一般比率から（比べる数字）"}
            value={basis.ratio.total}
            lines={[["担当会社の売上予算 × 一般比率の合計", null]]}
            emphasis={basis.kind === "ratio"}
          />
          <WalletTile
            label="差（今の人件費から − 一般比率）"
            value={showLabor ? basis.gapToRatio : null}
            lines={[
              [
                !showLabor
                  ? "差は人件費から出るため、職制長・上長が見られます"
                  : basis.gapToRatio === null
                  ? "メンバーの報酬が入ると出ます"
                  : basis.gapToRatio > 0
                    ? "一般比率より人件費が多め"
                    : "一般比率より人件費が少なめ",
                null,
              ],
            ]}
          />
          </>
          ) : null}
        </div>
      </section>

      {/* ── PL ── */}
      <section className="mb-12">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <h3>PL</h3>
            <span className="text-sm text-muted">
              {plan
                ? `期初（目標）は ${formatDateTime(plan.createdAt)} に ${members.find((m) => m.id === plan.createdBy)?.name ?? "—"} が確定`
                : "期初（目標）はまだ確定していません"}
            </span>
          </div>
          {canConfirm ? (
            <ActionForm
              action={confirmPlan}
              submitLabel={plan ? "目標を確定し直す" : "目標を確定"}
              submitVariant={plan ? "secondary" : "primary"}
              confirmMessage={plan ? "確定済みの目標を、今の見込みで上書きします。よろしいですか？" : undefined}
            >
              <input type="hidden" name="shokuseiId" value={shokusei.id} />
              <input type="hidden" name="periodId" value={period.id} />
              {plan ? <input type="hidden" name="overwrite" value="1" /> : null}
            </ActionForm>
          ) : null}
        </div>
        {plan && !snapshot ? <p className="notice notice-error mb-3">確定済みの目標の形が読めません。確定し直してください。</p> : null}
        <Table
          head={
            <tr>
              <Th className="w-40">項目</Th>
              <Th>中身</Th>
              <Th num className="w-32">期初（目標）</Th>
              <Th num className="w-32">実績</Th>
              <Th num className="w-32">差</Th>
            </tr>
          }
        >
          {rows.map((r) =>
            r.kind === "section" ? (
              <tr key={r.label}>
                <Td colSpan={5} className="!bg-surface-2 font-semibold">{r.label}</Td>
              </tr>
            ) : (
              <tr key={r.key}>
                <Td className={r.kind === "line" ? "pl-6" : "font-semibold"}>{r.label}</Td>
                <Td className="text-xs text-muted">{r.note}</Td>
                <Td num className={r.kind !== "line" ? "font-semibold" : r.plan === "unset" ? "text-muted" : ""}>{cell(r.plan)}</Td>
                <Td num className={r.kind !== "line" ? "font-semibold" : r.actual === "unset" ? "text-muted" : ""}>{cell(r.actual)}</Td>
                <Td num className={r.diff !== null && r.diff < 0 && r.kind === "profit" ? "text-error" : ""}>
                  {r.diff === null ? (r.plan === null && snapshot === null ? "" : "—") : formatDiffMan(r.diff)}
                </Td>
              </tr>
            ),
          )}
          <tr>
            <Td colSpan={5} className="!bg-surface-2 font-semibold">別枠</Td>
          </tr>
          <tr>
            <Td className="pl-6">媒体費（預かり分）</Td>
            <Td className="text-xs text-muted">利益に入れない。使い残しは会社に戻す</Td>
            <Td num>{man(result.media.budget)}</Td>
            <Td num>{man(result.media.paid)}</Td>
            <Td num className="text-xs text-muted">
              約束済み {man(result.media.committed)}・使い残し {man(result.media.unused)}
            </Td>
          </tr>
        </Table>
      </section>

      {/* ── 月別 ── */}
      <section id="monthly" className="mb-12 scroll-mt-8">
        <div className="mb-4 flex items-baseline gap-3">
          <h3>月別</h3>
          <span className="text-sm text-muted">月ごとの目標・実績・前年（職制 PL 雛形のスプレッドシートと同じ見方）</span>
        </div>
        {monthly ? (
          <MonthlyPl
            monthly={monthly}
            item={monthlyItem}
            currentMonth={monthOf(todayIso())}
            hrefFor={(m) => `/pl${q({})}&m=${m}#monthly`}
            laborBasis={basis.kind === "labor"}
            view={view}
          />
        ) : (
          <EmptyState title="この期は 6 か月ではないため、月別に分けられません" description="期は上期（4〜9 月）か下期（10〜3 月）の 6 か月で登録してください。" />
        )}
      </section>

      {/* ── 社内オーダーの明細 ── */}
      <section className="mb-12">
        <div className="mb-4 flex items-baseline gap-3">
          <h3>社内オーダーの明細</h3>
          <span className="text-sm text-muted">社内売上・社内外注の中身。検収済みはこの期に検収したもの（実績）、未検収は約束済み</span>
        </div>
        {orderLines.length === 0 ? (
          <EmptyState title="この期の社内オーダーはまだありません" description="プロジェクトのタスクを他の職制に頼む・頼まれると、ここに案件ごとに並びます。" />
        ) : (
          <div className="grid gap-6 xl:grid-cols-2">
            {(
              [
                ["受けた（社内売上）", received, "依頼元", (o: (typeof orderLines)[number]) => o.requesterShokuseiId],
                ["頼んだ（社内外注）", ordered, "受け手", (o: (typeof orderLines)[number]) => o.receiverShokuseiId],
              ] as const
            ).map(([label, list, partyLabel, partyOf]) => (
              <div key={label} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-3">
                  <h4 className="text-sm font-semibold">{label}</h4>
                  <span className="text-xs text-muted tabular-nums">
                    検収済み {man(list.filter((o) => o.acceptedAt).reduce((a, o) => a + (o.amount ?? 0), 0))}
                    {" ・ "}未検収 {man(list.filter((o) => !o.acceptedAt).reduce((a, o) => a + (o.amount ?? 0), 0))}
                  </span>
                </div>
                {list.length === 0 ? (
                  <p className="text-sm text-muted">ありません</p>
                ) : (
                  <Table
                    head={
                      <tr>
                        <Th>{partyLabel}</Th>
                        <Th>案件・タスク</Th>
                        <Th num>金額</Th>
                        <Th>検収</Th>
                      </tr>
                    }
                  >
                    {list.map((o) => (
                      <tr key={o.taskId}>
                        <Td className="whitespace-nowrap">
                          {shokuseiName(partyOf(o))}
                          {o.isReorder ? <div className="text-xs text-muted">再依頼</div> : null}
                        </Td>
                        <Td>
                          {visibleProjectIds.has(o.projectId) ? (
                            <Link href={`/p/${o.projectId}`} className="underline underline-offset-4">
                              {o.projectName}
                            </Link>
                          ) : (
                            <span className="text-muted">（見られない案件）</span>
                          )}
                          {visibleProjectIds.has(o.projectId) ? <div className="text-xs text-muted">{o.title}</div> : null}
                        </Td>
                        <Td num>{o.amount !== null ? man(o.amount) : "未定"}</Td>
                        <Td className="whitespace-nowrap">
                          {o.acceptedAt ? (
                            <Badge tone="success">{formatDate(o.acceptedAt)}</Badge>
                          ) : (
                            <Badge tone="warning">未検収</Badge>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </Table>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── 代行売上の明細 ── */}
      {result.agency ? (
        <section className="mb-12">
          <div className="mb-4 flex items-baseline gap-3">
            <h3>代行売上の明細</h3>
            <span className="text-sm text-muted">代行のプロジェクトごとの月の額。会社の売上 × 率はその月の会社の売上の実績から、給与の負担はその月の月収から出す</span>
          </div>
          <Table
            head={
              <tr>
                <Th>代行</Th>
                <Th>会社</Th>
                <Th>数え方</Th>
                {result.agency.months.map((m) => (
                  <Th key={m} num>{monthLabel(m)}</Th>
                ))}
                <Th num>実績の計</Th>
                <Th num>目標</Th>
              </tr>
            }
          >
            {agencyContracts.map((c) => {
              const shown = agencyContractAmountVisible(c.basis, showLabor);
              const yen = (n: number) => (shown ? man(n) : <span className="text-muted">—</span>);
              return (
                <tr key={c.projectId}>
                  <Td>
                    {visibleProjectIds.has(c.projectId) ? (
                      <Link href={`/p/${c.projectId}`} className="underline underline-offset-4">
                        {visibleProjectNames.get(c.projectId)}
                      </Link>
                    ) : (
                      <span className="text-muted">（見られない案件）</span>
                    )}
                    {canManageAgency && c.memberIds.length > 0 ? (
                      <div className="text-xs text-muted">{c.memberIds.map((id) => members.find((m) => m.id === id)?.name ?? `メンバー ${id}`).join("・")}</div>
                    ) : null}
                  </Td>
                  <Td>{companyName(c.companyId)}</Td>
                  <Td className="whitespace-nowrap">{AGENCY_BASIS_LABEL[c.basis]}</Td>
                  {c.actualByMonth.map((v, i) => (
                    <Td key={i} num className={c.missingActualMonths.includes(result.agency!.months[i]) ? "text-warning" : ""}>
                      {c.missingActualMonths.includes(result.agency!.months[i]) ? "未入力" : yen(v)}
                    </Td>
                  ))}
                  <Td num className="font-semibold">{yen(c.actualByMonth.reduce((s, v) => s + v, 0))}</Td>
                  <Td num>{yen(c.planByMonth.reduce((s, v) => s + v, 0))}</Td>
                </tr>
              );
            })}
          </Table>
          <ul className="mt-2 flex flex-col gap-1 text-xs text-muted">
            <li>
              数える月はプロジェクトの開始日〜終了日にかかる月で、率はその月の月末に効いている率です。会社の売上 × 率は、会社の売上の実績が入った月だけ数えます（管理 → 会社と売上予算）。給与の負担は今月までの月を、その月の月収（手当・法定福利費は入れない）で数えます。
            </li>
            <li>目標は、会社の売上 × 率が売上予算を 6 か月に割った額 × 率、給与の負担が期の初日の月収 × 率です。</li>
            {agencyContracts.some((c) => !agencyContractAmountVisible(c.basis, showLabor)) ? <li>給与の負担の円は人の給与から出るため、職制長・上長が見られます。</li> : null}
            {canManageAgency ? <li>率と負担するメンバーは、それぞれのプロジェクトのページの「代行」で見て決めます（管理者・職制長だけ）。</li> : null}
          </ul>
          {agencyMissingMonths.length > 0 ? (
            <p className="notice notice-error mt-3">
              会社の売上の実績が未入力の月があります（{agencyMissingMonths.map(monthLabel).join("・")}）。その月の代行売上は 0 円で数えています。管理者が 管理 → 会社と売上予算 で入れます。
            </p>
          ) : null}
          {showLabor && agencyContracts.some((c) => c.missingSalary.length > 0) ? (
            <p className="notice notice-error mt-3">
              給与の負担で、月収が出ない人がいます（報酬が未登録、または社長・社員以外で人件費に入れない人）。その人の分は 0 円で数えています
              {canManageAgency
                ? `（${[...new Set(agencyContracts.flatMap((c) => c.missingSalary.map((x) => x.memberId)))].map((id) => members.find((m) => m.id === id)?.name ?? `メンバー ${id}`).join("・")}）`
                : ""}
              。
            </p>
          ) : null}
        </section>
      ) : null}

      {/* ── 会社別内訳 ── */}
      <section className="mb-12">
        <div className="mb-4 flex items-baseline gap-3">
          <h3>会社別の内訳</h3>
          <span className="text-sm text-muted">
            {showLabor ? "予算・使い道・残り（会社ごとに同じ式）" : "予算・社内売上（使い道と残りの円は人件費を含むため、職制長・上長が見られます）"}
          </span>
        </div>
        {result.byCompany.length === 0 ? (
          <EmptyState title="担当会社・実績がまだありません" description="管理画面の担当表と会社の売上予算を入れると、ここに会社ごとの内訳が出ます。" />
        ) : (
          <Table
            head={
              <tr>
                <Th>会社</Th>
                {companyCols.map(([, label]) => (
                  <Th key={label} num>{label}</Th>
                ))}
                {showLabor ? (
                  <>
                    <Th num>目標の残り</Th>
                    <Th num>差</Th>
                  </>
                ) : null}
              </tr>
            }
          >
            {result.byCompany.map((c) => {
              const p = planByCompany.get(c.companyId) ?? null;
              const d = diff(c.profit, p?.profit ?? null);
              return (
                <tr key={String(c.companyId)}>
                  <Td>{companyName(c.companyId)}</Td>
                  {companyCols.map(([key, label]) => (
                    <Td key={label} num className={key === "profit" ? "font-semibold" : ""}>{man(c[key])}</Td>
                  ))}
                  {showLabor ? (
                    <>
                      <Td num>{p ? man(p.profit) : ""}</Td>
                      <Td num>{d === null ? "" : formatDiffMan(d)}</Td>
                    </>
                  ) : null}
                </tr>
              );
            })}
          </Table>
        )}
      </section>

      {/* ── 社外支出 ── */}
      <section>
        <div className="mb-4 flex items-baseline gap-3">
          <h3>社外支出</h3>
          <span className="text-sm text-muted">支払済み = 使った、予定・発注済み = 約束済み。媒体費は別枠、派遣・業務委託・アルバイト・社長は PL の「社員以外の人件費」に入る</span>
        </div>
        {shownExpenses.length === 0 ? (
          hiddenExpenseCount > 0 ? null : <EmptyState title="この期の社外支出はまだありません" />
        ) : (
          <Table
            head={
              <tr>
                <Th>日付</Th>
                <Th>種類</Th>
                <Th>会社</Th>
                <Th>仕事</Th>
                <Th>状態</Th>
                <Th num>金額</Th>
                <Th>メモ</Th>
              </tr>
            }
          >
            {shownExpenses.map((e) => (
              <tr key={e.id}>
                <Td className="tabular-nums whitespace-nowrap">{formatDate(e.spentOn, { withYear: true })}</Td>
                <Td>{EXPENSE_KIND_LABEL[e.kind]}</Td>
                <Td>{companyName(e.companyId)}</Td>
                <Td>{e.projectId ? (projects.find((p) => p.id === e.projectId)?.name ?? "—") : "—"}</Td>
                <Td>
                  <Badge tone={e.status === "paid" ? "default" : "info"}>{EXPENSE_STATUS_LABEL[e.status]}</Badge>
                </Td>
                <Td num>{formatYen(e.amount)}</Td>
                <Td className="text-xs text-muted">{e.note ?? ""}</Td>
              </tr>
            ))}
          </Table>
        )}
        {hiddenExpenseCount > 0 ? (
          <p className="mt-3 text-xs text-muted">派遣・業務委託・アルバイト・社長の行は人の報酬なので、職制長・上長が見られます。</p>
        ) : null}
        {canAddExpense ? (
          <Card title="社外支出を登録" className="mt-4">
            <ActionForm action={createExpense} submitLabel="登録" className="flex-wrap">
              <input type="hidden" name="shokuseiId" value={shokusei.id} />
              <input type="hidden" name="periodId" value={period.id} />
              <Labeled label="日付">
                <input name="spentOn" type="date" required min={period.startDate} max={period.endDate} className="input" />
              </Labeled>
              <Labeled label="種類">
                <select name="kind" required className="select" defaultValue="">
                  <option value="" disabled>選ぶ</option>
                  {EXPENSE_KINDS.map((k) => <option key={k} value={k}>{EXPENSE_KIND_LABEL[k]}</option>)}
                </select>
              </Labeled>
              <Labeled label="状態">
                <select name="status" required className="select" defaultValue="">
                  <option value="" disabled>選ぶ</option>
                  {EXPENSE_STATUSES.map((s) => <option key={s} value={s}>{EXPENSE_STATUS_LABEL[s]}</option>)}
                </select>
              </Labeled>
              <Labeled label="金額（円）">
                <input name="amount" type="number" min={1} step={1} required className="input num text-right" />
              </Labeled>
              <Labeled label="会社">
                <select name="companyId" className="select" defaultValue="">
                  <option value="">会社なし</option>
                  {companies.filter((c) => c.archivedAt === null).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Labeled>
              <Labeled label="仕事（任意）">
                <select name="projectId" className="select" defaultValue="">
                  <option value="">なし</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Labeled>
              <Labeled label="メモ">
                <input name="note" maxLength={200} className="input" />
              </Labeled>
            </ActionForm>
          </Card>
        ) : null}
      </section>

      <ShokuseiToolsSection
        shokuseiId={shokusei.id}
        months={periodMonths(period.startDate, period.endDate)}
        showYen={showLabor}
        editable={canAddExpense}
      />
    </>
  );
}

/**
 * 職制インフラ（毎月）。チームで共有するもの（チームプラン・サーバ・共有アカウントなど）の月額で、この職制の社外支出に毎月入る
 * （今日を含む月までは使った、それより後は約束済み。lib/pl/shokusei-tools.ts）。人件費にも予算の元にも入れない。
 * 額は社外支出の合計の円と同じ人（cost.viewTotal）にだけ出す。入れられるのは社外支出を登録できる人（expense.create）。
 */
async function ShokuseiToolsSection({ shokuseiId, months, showYen, editable }: { shokuseiId: number; months: string[]; showYen: boolean; editable: boolean }) {
  const tools = await loadShokuseiTools(shokuseiId);
  const today = todayIso();
  const current = perHeadItemsOn(tools, today);
  const monthly = shokuseiToolMonthly(tools, months);
  const yen = (n: number) => (showYen ? formatYen(n) : "—");
  return (
    <section id="infra" className="mt-12 scroll-mt-8">
      <div className="mb-4 flex flex-wrap items-baseline gap-3">
        <h3>職制インフラ（毎月）</h3>
        <span className="text-sm text-muted">
          チームで共有するもの（チームプラン・サーバ・共有アカウントなど）。この職制の社外支出に毎月入ります（人件費にも予算の元にも入れません）。その人のアカウント（席）に付くものは、人のページの「個人インフラ」の個人のツールへ
        </span>
      </div>
      {tools.length === 0 ? (
        <EmptyState title="職制インフラはまだありません" />
      ) : (
        <>
          <Table
            dense
            head={
              <tr>
                <Th>名前</Th>
                <Th>適用日</Th>
                <Th num>月額</Th>
                <Th>今</Th>
                {editable ? <Th /> : null}
              </tr>
            }
          >
            {tools.map((t) => {
              const isCurrent = current.some((c) => c.name === t.name && c.effectiveOn === t.effectiveOn);
              return (
                <tr key={t.id}>
                  <Td>{t.name}</Td>
                  <Td className="tabular-nums whitespace-nowrap">{formatDate(t.effectiveOn, { withYear: true })}</Td>
                  <Td num>{t.monthlyAmount === 0 ? "やめた（0 円）" : yen(t.monthlyAmount)}</Td>
                  <Td>{isCurrent ? <Badge tone="info">効いている</Badge> : null}</Td>
                  {editable ? (
                    <Td>
                      <div className="flex justify-end gap-2">
                        {isCurrent && t.effectiveOn < today ? (
                          <ActionForm action={addShokuseiTool} submitLabel="やめる" submitVariant="secondary" confirmMessage={`${t.name} を今日（${today}）でやめます。よろしいですか？`}>
                            <input type="hidden" name="shokuseiId" value={shokuseiId} />
                            <input type="hidden" name="name" value={t.name} />
                            <input type="hidden" name="monthlyAmount" value={0} />
                            <input type="hidden" name="effectiveOn" value={today} />
                          </ActionForm>
                        ) : null}
                        <ActionForm action={deleteShokuseiTool} submitLabel="消す" submitVariant="secondary" confirmMessage={`${t.name}（${t.effectiveOn} から）の行を消します。よろしいですか？`}>
                          <input type="hidden" name="shokuseiId" value={shokuseiId} />
                          <input type="hidden" name="id" value={t.id} />
                        </ActionForm>
                      </div>
                    </Td>
                  ) : null}
                </tr>
              );
            })}
          </Table>
          {showYen ? (
            <p className="mt-2 text-xs text-muted">
              月の合計（月末時点）：{months.map((m, i) => `${Number(m.slice(5))}月 ${formatYen(monthly[i])}`).join("・")}（期の合計 {formatYen(monthly.reduce((a, b) => a + b, 0))}）
            </p>
          ) : null}
        </>
      )}
      {editable ? (
        <Card title="職制インフラを追加" className="mt-4">
          <ActionForm action={addShokuseiTool} submitLabel="追加" className="flex-wrap">
            <input type="hidden" name="shokuseiId" value={shokuseiId} />
            <ToolNameAmountFields idPrefix="shokusei-tool" namePlaceholder="Figma チームプラン" />
            <Labeled label="適用日">
              <input name="effectiveOn" type="date" max={DATE_INPUT_MAX} required defaultValue={today} className="input" />
            </Labeled>
          </ActionForm>
          <p className="mt-2 text-xs text-muted">名前ごとに、適用日から次の行の前日まで効きます。額を変えるときは新しい適用日で足し、やめるときは「やめる」（今日で 0 円の行を足す）。</p>
        </Card>
      ) : null}
    </section>
  );
}

/** 万円の数字を 0 から増やす。止まったときの表記は formatManAuto と同じ（端数があれば小数 1 桁、マイナスは「−」）。 */
function CountMan({ yen }: { yen: number }) {
  const abs = Math.abs(yen);
  const decimals = abs % 10000 === 0 ? 0 : 1;
  return <AnimatedNumber value={Number((abs / 10000).toFixed(decimals))} decimals={decimals} prefix={yen < 0 ? "−" : ""} suffix=" 万" />;
}

function WalletTile({
  label,
  value,
  lines,
  emphasis,
  text,
  count,
}: {
  label: string;
  /** null は「まだ出せない」（— と表示）。text があればそちらを出す（時間など）。 */
  value: number | null;
  text?: string;
  lines: [string, number | null][];
  emphasis?: boolean;
  /** 数字を 0 から増やして見せる（1 画面 1 つまで。財布の「使える残り」だけ） */
  count?: boolean;
}) {
  return (
    <div className={`rounded-[var(--r)] px-4 py-3 ${emphasis ? "bg-text text-inverse" : "bg-surface"}`}>
      <div className={`text-xs ${emphasis ? "" : "text-muted"}`}>{label}</div>
      <div className={`tabular-nums mt-1 font-display text-2xl font-semibold ${value !== null && value < 0 ? "text-error" : ""}`}>{text ?? (value === null ? "—" : count ? <CountMan yen={value} /> : man(value))}</div>
      <ul className={`mt-2 flex flex-col gap-0.5 text-xs ${emphasis ? "" : "text-muted"}`}>
        {lines.map(([l, v]) => (
          <li key={l} className="flex justify-between gap-2">
            <span>{l}</span>
            {v !== null ? <span className="num whitespace-nowrap">{man(v)}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}
