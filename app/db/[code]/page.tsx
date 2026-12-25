/**
 * 職制 DB（spec §5 /db/[code]）。タブ：表／ボード／ガント／カレンダー／受けたオーダー／提案／メンバー（?tab=）。
 * 提案のタブは、提案できる人（proposal.create）・返事をする人（proposal.decide）・この職制に提案を出したことのある人だけに出す。
 * メンバーは所属（主な職制 → 兼務の順）。全員が見てよい基本情報だけ（/people と同じ範囲）。
 * 絞り込み：ステータス（既定はアーカイブ以外）・会社・メンバー（URL に保持）。
 * 一覧に出すのは can(actor, "project.view") が true のものだけ（非公開を漏らさない）。新規作成は project.create の人だけ。
 * 表には時間と予算（予算時間・使った時間（承認済み）・消化率・残業比率・KPI 達成）も出す。円は出さない。
 * 表の見出しで並べ替えられる。並びは人ごとに覚え（lib/user-sort.ts）、同じ並びをボード・ガントにも使う。
 * 表のタブの上に「会社DB から（まだ受けていない）」：この職制が一致した会社DB のプロジェクトのうち、まだ受けていないもの（spec §11「職制DB とつなぐ」）。
 * 受けるのは company.linkProject の人だけ。受けたプロジェクトは一覧に「会社DB」の印が付く。
 */
import "@/app/p/_components/hub.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { ArrowSquareOut, LockSimple } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { Badge, EmptyState, ItemIcon, PageHeader, SortTh, Table, Tabs, Td, Th } from "@/components/ui";
import { currentGrade } from "@/lib/talent/history";
import { loadGradeChanges, loadPageHandles, loadShokuseiMembers } from "@/lib/talent/queries";
import type { MemberRole } from "@/db/schema";
import { setUserSort } from "@/lib/actions/user-sort";
import { getUserSort } from "@/lib/user-sort";
import { sortRows, type SortSpec } from "@/lib/table-sort";
import { Gantt, type GanttZoom } from "@/components/gantt/Gantt";
import { can, type Actor } from "@/lib/authz";
import { getActor, requireActorPage } from "@/lib/session";
import { loadExternalProjects } from "@/lib/external-data";
import { ExternalShokuseiDb } from "@/app/_components/external/ExternalViews";
import { todayIso } from "@/lib/dates";
import { formatDate, formatHours, formatPct, formatYen } from "@/lib/format";
import { PROJECT_STATUS, PROJECT_STATUSES, TASK_STATUSES, parseProjectStatus, type ProjectStatus } from "@/lib/status";
import { idParam, loadMasters, loadProjectHoursSummaries, loadReceivedOrders, loadTasks, loadVisibleProjects, param, refOf } from "@/app/p/_lib/data";
import { ganttRowsFor, ganttSortGetters } from "@/app/p/_lib/gantt";
import { GanttSort } from "@/components/gantt/GanttSort";
import type { ProjectHoursSummary } from "@/lib/pl";
import { calendarRange, loadCalendarEvents, parseMonth } from "@/app/p/_lib/calendar";
import { Filters } from "@/app/p/_components/Filters";
import { MonthCalendar } from "@/app/p/_components/MonthCalendar";
import { Board } from "./_components/Board";
import { NewProjectButton } from "./_components/NewProjectButton";
import { defaultOwnerId, ownerCandidates } from "@/app/p/_lib/owners";
import { ReceivedStatus } from "./_components/ReceivedStatus";
import { OrderResponseControls } from "./_components/OrderResponseControls";
import { ORDER_RESPONSES, orderResponseOf } from "@/lib/order-response";
import { canViewPersonCost } from "@/lib/talent/access";
import { loadPersonCosts } from "@/lib/pl/queries";
import { sumPersonCosts } from "@/lib/pl";
import { PersonCostTable } from "@/components/person-cost/PersonCost";
import { countPendingProposals, loadProposals } from "@/app/db/_lib/proposals";
import { DecideProposalActions, NewProposalButton, OwnProposalActions } from "./_components/ProposalForms";
import { PROPOSAL_STATUS_LABEL, proposalTone } from "@/lib/proposals";
import { orgColorClass, shokuseiColorKey } from "@/lib/org/colors";
import { loadSheetDrafts } from "@/lib/sheets/queries";
import { ReceiveForm } from "@/app/company/_components/ReceiveForm";
import { nameWithExternal } from "@/lib/master-labels";

const TABS = [
  { key: "table", label: "表" },
  { key: "board", label: "ボード" },
  { key: "gantt", label: "ガント" },
  { key: "calendar", label: "カレンダー" },
  { key: "orders", label: "受けたオーダー" },
  { key: "proposals", label: "提案" },
  { key: "members", label: "メンバー" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const TAB_KEYS: ReadonlySet<string> = new Set(TABS.map((t) => t.key));
const ZOOMS: ReadonlySet<string> = new Set(["day", "week", "month"]);

type Props = {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function findShokusei(code: string) {
  if (!/^[a-z][a-z0-9]{0,15}$/.test(code)) return null;
  const [s] = await db
    .select()
    .from(schema.shokusei)
    .where(and(eq(schema.shokusei.code, code), isNull(schema.shokusei.archivedAt)))
    .limit(1);
  return s ?? null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await findShokusei((await params).code);
  // 外部の人には、見てよい職制の名前だけ title に出す
  const actor = await getActor();
  const s = found && (!actor?.isExternal || actor.externalShokuseiIds?.has(found.id)) ? found : null;
  const title = `${s?.name ?? "職制"} DB | 職制ハブ`;
  return { title, openGraph: { title } };
}

export default async function ShokuseiDbPage({ params, searchParams }: Props) {
  // 外部の人も入れる（見てよい職制だけ。関わるプロジェクトとタスクを読むだけの ExternalShokuseiDb で出す）
  const actor = await requireActorPage({ allowExternal: true });
  const s = await findShokusei((await params).code);
  if (!s) notFound();
  if (actor.isExternal) {
    if (!(actor.externalShokuseiIds?.has(s.id) ?? false)) notFound();
    return <ExternalShokuseiDb name={s.name} projects={await loadExternalProjects(actor, s.id)} today={todayIso()} />;
  }
  const sp = await searchParams;
  const tabRaw = param(sp, "tab");
  const tabAsked: TabKey = tabRaw && TAB_KEYS.has(tabRaw) ? (tabRaw as TabKey) : "table";
  const canPropose = can(actor, "proposal.create", { shokuseiId: s.id });
  const canDecide = can(actor, "proposal.decide", { shokuseiId: s.id });
  const showProposals = canPropose || canDecide || (await hasOwnProposal(actor.id, s.id));
  const tab: TabKey = tabAsked === "proposals" && !showProposals ? "table" : tabAsked;
  const pendingProposals = await countPendingProposals(actor, s.id);
  const statusRaw = param(sp, "status");
  const statuses: readonly ProjectStatus[] | "all" | null =
    statusRaw === "all" ? "all" : parseProjectStatus(statusRaw) ? [parseProjectStatus(statusRaw)!] : null;
  const companyId = idParam(param(sp, "company"));
  const memberId = idParam(param(sp, "member"));
  const today = todayIso();

  const masters = await loadMasters();
  const filter = { shokuseiId: s.id, companyId, memberId, statuses };
  const companyName = (id: number | null) => masters.companies.find((c) => c.id === id)?.name ?? null;
  /** 表の会社セル：ブランドがあれば「会社 / ブランド」。 */
  const companyBrandLabel = (p: { companyId: number | null; brandId: number | null }) => {
    const company = companyName(p.companyId);
    if (company === null) return null;
    const brand = masters.brands.find((b) => b.id === p.brandId)?.name;
    return brand ? `${company} / ${brand}` : company;
  };
  const memberName = (id: number | null) => masters.members.find((m) => m.id === id)?.name ?? null;
  const projectSort = await getUserSort("dbProjects", actor.id);
  const noProjects = tab === "orders" || tab === "members" || tab === "proposals";
  const loaded = noProjects ? [] : await loadVisibleProjects(actor, filter);
  const hoursOf = tab === "table" ? await loadProjectHoursSummaries(loaded) : new Map<number, ProjectHoursSummary>();
  const sumOf = (id: number) => hoursOf.get(id) ?? null;
  const projects =
    noProjects
      ? []
      : sortRows(
          loaded,
          {
            // 会社・名前・ステータス・開始日・終了日・既定はガントの「並び」と同じ値
            ...ganttSortGetters(masters),
            members: (p) => p.memberIds.map((id) => memberName(id)).filter(Boolean).join("、"),
            progress: (p) => p.progressNote,
            kgi: (p) => p.kgi,
            url: (p) => p.url,
            budget: (p) => (p.budgetHours === null ? null : Number(p.budgetHours)),
            used: (p) => sumOf(p.id)?.usedHours ?? null,
            consumption: (p) => sumOf(p.id)?.consumptionPct ?? null,
            overtime: (p) => sumOf(p.id)?.overtimeRatio ?? null,
            kpi: (p) => sumOf(p.id)?.kpi.achievementRate ?? null,
          },
          projectSort,
        );
  const sth = { action: setUserSort, table: "dbProjects", sort: projectSort } as const;
  const canCreate = can(actor, "project.create", { shokuseiId: s.id });

  const keep = (extra: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const k of ["status", "company", "member"]) {
      const v = param(sp, k);
      if (v) q.set(k, v);
    }
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    return `/db/${s.code}?${q.toString()}`;
  };

  return (
    <div className="hub-page">
      <div>
        <PageHeader
          eyebrow="職制 DB"
          title={s.name}
          titleLead={shokuseiColorKey(s.color) ? <span className={`org-dot org-dot-lg ${orgColorClass(shokuseiColorKey(s.color))}`} aria-hidden /> : undefined}
          description="この職制のプロジェクト。プロジェクトは KGI（クライアントにとっての結果）を持ち、主は基本その職制の上長。タスクは KPI を持ち、担当はメンバー（上長も）。行を開くと本文・タスク・議事録のページになります。"
          actions={
            canCreate ? (
              <NewProjectButton
                shokuseiId={s.id}
                companies={masters.companies}
                owners={ownerCandidates(masters.members, s.id)}
                defaultOwnerId={defaultOwnerId(ownerCandidates(masters.members, s.id).leads, actor.id)}
                agencyMembers={
                  can(actor, "agency.manage", { shokuseiId: s.id })
                    ? masters.members.filter((m) => m.shokuseiIds.includes(s.id)).map((m) => ({ id: m.id, name: m.name }))
                    : null
                }
                today={today}
              />
            ) : null
          }
        />
        <div className="flex flex-col gap-4">
          <Tabs
            ariaLabel="表示の切り替え"
            active={tab}
            items={TABS.filter((t) => t.key !== "proposals" || showProposals).map((t) => ({
              key: t.key,
              label: t.key === "proposals" && pendingProposals > 0 ? `${t.label}（${pendingProposals}）` : t.label,
              href: keep({ tab: t.key }),
            }))}
          />
          {!noProjects ? (
            <Filters
              fields={[
                {
                  name: "status",
                  label: "ステータス",
                  placeholder: "アーカイブ以外",
                  options: [
                    { value: "all", label: "すべて" },
                    ...PROJECT_STATUSES.map((x) => ({ value: x, label: PROJECT_STATUS[x].label })),
                  ],
                },
                { name: "company", label: "会社", placeholder: "すべて", options: masters.companies.map((c) => ({ value: String(c.id), label: c.name })) },
                { name: "member", label: "メンバー", placeholder: "すべて", options: masters.members.map((m) => ({ value: String(m.id), label: nameWithExternal(m.name, m.isExternal) })) },
              ]}
            />
          ) : null}
        </div>
      </div>

      {tab === "table" ? <SheetDrafts actor={actor} shokuseiId={s.id} masters={masters} /> : null}

      {tab === "table" ? (
        projects.length === 0 ? (
          <EmptyState title="プロジェクトがありません" description={canCreate ? "右上の「新規プロジェクト」から作れます。" : "絞り込みを変えると出てくるかもしれません。"} />
        ) : (
          <Table
            head={
              <tr>
                <SortTh {...sth} column="company">会社</SortTh>
                <SortTh {...sth} column="name">プロジェクト名</SortTh>
                <SortTh {...sth} column="status">ステータス</SortTh>
                <SortTh {...sth} column="members">メンバー</SortTh>
                <SortTh {...sth} column="endDate">終了日</SortTh>
                <SortTh {...sth} column="progress">進捗</SortTh>
                <SortTh {...sth} column="kgi">KGI</SortTh>
                <SortTh {...sth} column="budget" num>予算時間</SortTh>
                <SortTh {...sth} column="used" num>使った時間</SortTh>
                <SortTh {...sth} column="consumption" num>消化率</SortTh>
                <SortTh {...sth} column="overtime" num>残業比率</SortTh>
                <SortTh {...sth} column="kpi" num>KPI 達成</SortTh>
                <SortTh {...sth} column="url">URL</SortTh>
              </tr>
            }
          >
            {projects.map((p) => (
              <tr key={p.id}>
                <Td className="whitespace-nowrap">{companyBrandLabel(p) ?? "—"}</Td>
                <Td className="min-w-48">
                  <Link href={`/p/${p.id}`} className="font-medium underline underline-offset-4">
                    {p.isPrivate ? <LockSimple size={16} className="mr-1 inline" aria-label="非公開" /> : null}
                    <ItemIcon icon={p.icon} className="mr-1 inline align-[-2px]" />
                    {p.name}
                  </Link>
                  {p.sheetPjId !== null && p.sheetUnlinkedAt === null ? (
                    <span className="ml-2 align-middle"><Badge tone="info">会社DB {p.sheetPjId}</Badge></span>
                  ) : null}
                </Td>
                <Td>
                  <Badge status={p.status} />
                </Td>
                <Td className="text-xs">{p.memberIds.map((id) => memberName(id)).filter(Boolean).join("、") || "—"}</Td>
                <Td className={`num text-left ${p.endDate && p.endDate < today && p.status !== "archived" ? "text-error" : ""}`}>
                  {formatDate(p.endDate, { withYear: true })}
                </Td>
                <Td className="max-w-64 text-xs">
                  <span className="line-clamp-2">{p.progressNote ?? "—"}</span>
                </Td>
                <Td className="max-w-64 text-xs">
                  <span className="line-clamp-2">{p.kgi ?? "—"}</span>
                </Td>
                <HoursCells budget={p.budgetHours === null ? null : Number(p.budgetHours)} s={sumOf(p.id)} />
                <Td>
                  {p.url ? (
                    <a href={p.url} target="_blank" rel="noreferrer" aria-label="URL を開く" className="btn btn-ghost btn-sm">
                      <ArrowSquareOut size={16} />
                    </a>
                  ) : (
                    "—"
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )
      ) : null}

      {tab === "board" ? (
        <Board
          columns={PROJECT_STATUSES.filter((x) => x !== "archived" || statuses === "all" || (Array.isArray(statuses) && statuses.includes("archived")))}
          cards={projects.map((p) => ({
            id: p.id,
            name: p.name,
            icon: p.icon,
            status: p.status,
            company: companyName(p.companyId),
            endDate: p.endDate,
            members: p.memberIds.map((id) => memberName(id)).filter((x): x is string => x !== null),
            isPrivate: p.isPrivate,
            canMove: can(actor, "project.editProps", refOf(p)),
          }))}
        />
      ) : null}

      {tab === "gantt" ? (
        <GanttTab actor={actor} projects={projects} members={masters.members} companyName={companyName} today={today} zoomRaw={param(sp, "zoom")} sort={projectSort} />
      ) : null}

      {tab === "calendar" ? (
        <CalendarTab
          actor={actor}
          filter={filter}
          month={parseMonth(param(sp, "month"), today)}
          today={today}
          hrefFor={(m) => keep({ tab: "calendar", month: m })}
        />
      ) : null}

      {tab === "orders" ? <OrdersTab actor={actor} shokuseiId={s.id} masters={masters} /> : null}

      {tab === "proposals" ? <ProposalsTab actor={actor} shokuseiId={s.id} masters={masters} canPropose={canPropose} /> : null}

      {tab === "members" ? <MembersTab actor={actor} shokuseiId={s.id} today={today} /> : null}
    </div>
  );
}

/** 会社DB から（まだ受けていない）：畳める節。受ける人には主を選んで受けるボタン、ほかの人には一覧だけ。 */
async function SheetDrafts({ actor, shokuseiId, masters }: { actor: Actor; shokuseiId: number; masters: Awaited<ReturnType<typeof loadMasters>> }) {
  const drafts = await loadSheetDrafts(actor, shokuseiId);
  if (drafts.length === 0) return null;
  const canReceive = can(actor, "company.linkProject", { shokuseiId });
  const owners = ownerCandidates(masters.members.filter((m) => !m.isExternal), shokuseiId);
  return (
    <details className="rounded-[var(--r)] bg-surface px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold">
        会社DB から（まだ受けていない）{drafts.length} 件
        <span className="ml-2 text-xs font-normal text-muted">会社DB でこの職制になっているプロジェクトです。受けると職制DB のプロジェクトになり、ログ・予算時間・KGI を付けられます</span>
      </summary>
      <div className="mt-3">
        <Table
          head={
            <tr>
              <Th>会社</Th>
              <Th>PJ ID</Th>
              <Th>プロジェクト</Th>
              <Th>大分類</Th>
              <Th>状態</Th>
              <Th>{canReceive ? "受ける" : ""}</Th>
            </tr>
          }
        >
          {drafts.map((d) => (
            <tr key={`${d.companyId}:${d.pjId}`}>
              <Td className="whitespace-nowrap">
                <Link href={`/company/${d.companyId}`} className="underline underline-offset-4">{d.companyName}</Link>
              </Td>
              <Td className="whitespace-nowrap tabular-nums">{d.pjId}</Td>
              <Td className="min-w-48">{d.name || "（名前なし）"}</Td>
              <Td className="whitespace-nowrap text-xs">{d.division ?? "—"}</Td>
              <Td className="whitespace-nowrap text-xs">{d.status ?? "—"}</Td>
              <Td>
                {canReceive ? (
                  <ReceiveForm companyId={d.companyId} pjId={d.pjId} owners={owners} defaultOwnerId={defaultOwnerId(owners.leads, actor.id)} />
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      </div>
    </details>
  );
}

const pct1 = (v: number | null) => (v === null ? "—" : formatPct(Math.round(v * 10) / 10));

/** 予算時間・使った時間（承認済み）・消化率・残業比率・KPI 達成の 5 列。 */
function HoursCells({ budget, s }: { budget: number | null; s: ProjectHoursSummary | null }) {
  return (
    <>
      <Td num>{budget === null ? <span className="text-muted">—</span> : formatHours(budget)}</Td>
      <Td num>
        {s ? formatHours(s.usedHours) : "—"}
        {s && s.pendingHours > 0 ? <div className="text-xs text-muted">未承認 {formatHours(s.pendingHours)}</div> : null}
      </Td>
      <Td num className={s?.consumptionPct != null && s.consumptionPct > 100 ? "font-semibold text-error" : ""}>{pct1(s?.consumptionPct ?? null)}</Td>
      <Td num>{pct1(s?.overtimeRatio == null ? null : s.overtimeRatio * 100)}</Td>
      <Td num>
        {pct1(s?.kpi.achievementRate == null ? null : s.kpi.achievementRate * 100)}
        {s && s.kpi.judged > 0 ? <div className="text-xs text-muted">{s.kpi.judged} 件判定</div> : null}
      </Td>
    </>
  );
}

async function hasOwnProposal(memberId: number, shokuseiId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: schema.projectProposals.id })
    .from(schema.projectProposals)
    .where(and(eq(schema.projectProposals.shokuseiId, shokuseiId), eq(schema.projectProposals.proposedBy, memberId)))
    .limit(1);
  return row !== undefined;
}

/** 提案のタブ：提案するボタン（proposal.create）と、見てよい提案（返事待ち → 決まったもの）。 */
async function ProposalsTab({
  actor,
  shokuseiId,
  masters,
  canPropose,
}: {
  actor: Actor;
  shokuseiId: number;
  masters: Awaited<ReturnType<typeof loadMasters>>;
  canPropose: boolean;
}) {
  const proposals = await loadProposals(actor, shokuseiId);
  const companies = masters.companies.map((c) => ({ id: c.id, name: c.name }));
  const companyName = (id: number | null) => masters.companies.find((c) => c.id === id)?.name ?? null;
  const brandName = (id: number | null) => masters.brands.find((b) => b.id === id)?.name ?? null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {canPropose
            ? "始めたい仕事を職制長・上長に提案できます。「始める」になると、その中身でプロジェクトができ、あなたが主になります。"
            : "メンバーからの「始めたい仕事」。始めると、その中身でプロジェクトができ、提案した人が主になります。見送るときは理由を書きます。"}
        </p>
        {canPropose ? <NewProposalButton shokuseiId={shokuseiId} companies={companies} brands={masters.brands} /> : null}
      </div>
      {proposals.length === 0 ? (
        <EmptyState title="提案はまだありません" description={canPropose ? "右の「プロジェクトを提案する」から出せます。" : "メンバーが提案するとここに並びます。"} />
      ) : (
        <div className="flex flex-col gap-3">
          {proposals.map((p) => {
            const draft = { id: p.id, name: p.name, icon: p.icon, companyId: p.companyId, brandId: p.brandId, kgi: p.kgi, budgetHours: p.budgetHours, reason: p.reason };
            const company = companyName(p.companyId);
            const brand = brandName(p.brandId);
            return (
              <article key={p.id} className="flex flex-col gap-2 rounded-[var(--r-md)] bg-surface p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={proposalTone(p.status)}>{PROPOSAL_STATUS_LABEL[p.status]}</Badge>
                  <ItemIcon icon={p.icon} className="inline align-[-2px]" />
                  <span className="font-medium">{p.name}</span>
                  <span className="text-xs text-muted">
                    提案：{p.proposerName}・{formatDate(todayIso(p.createdAt), { withYear: true })}
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-sm">{p.reason}</p>
                <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
                  <div>
                    <dt className="inline">会社：</dt>
                    <dd className="inline">{company ? (brand ? `${company} / ${brand}` : company) : "未設定"}</dd>
                  </div>
                  <div>
                    <dt className="inline">KGI：</dt>
                    <dd className="inline">{p.kgi ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="inline">予算時間：</dt>
                    <dd className="inline">{p.budgetHours === null ? "—" : formatHours(Number(p.budgetHours))}</dd>
                  </div>
                </dl>
                {p.status === "approved" ? (
                  <p className="text-sm">
                    {formatDate(p.decidedAt, { withYear: true })} に始めました（{p.deciderName ?? "—"}）。
                    {p.projectId !== null ? (
                      <Link href={`/p/${p.projectId}`} className="ml-1 underline underline-offset-4">
                        プロジェクトを開く
                      </Link>
                    ) : (
                      "（プロジェクトは削除されています）"
                    )}
                  </p>
                ) : null}
                {p.status === "declined" ? (
                  <p className="text-sm">
                    {formatDate(p.decidedAt, { withYear: true })} に見送りました（{p.deciderName ?? "—"}）。理由：{p.declineReason}
                  </p>
                ) : null}
                {p.canEditOwn ? <OwnProposalActions draft={draft} companies={companies} brands={masters.brands} /> : null}
                {p.canDecide ? <DecideProposalActions draft={draft} proposerName={p.proposerName} companies={companies} brands={masters.brands} /> : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

const ROLE_LABEL: Record<MemberRole, string> = { chief: "職制長", lead: "上長", member: "メンバー" };

async function MembersTab({ actor, shokuseiId, today }: { actor: Actor; shokuseiId: number; today: string }) {
  const [members, handles] = await Promise.all([loadShokuseiMembers(shokuseiId), loadPageHandles()]);
  if (members.length === 0) {
    return <EmptyState title="所属メンバーがいません" description="管理 → メンバー で主な職制か兼務にこの職制を入れると並びます。" />;
  }
  const changes = await loadGradeChanges(members.map((m) => m.id));
  const primaryCount = members.filter((m) => m.kind === "primary").length;
  // かかっている金額：主な職制がこの職制の人のうち、見られる人の分だけ読む（cost.viewPersonTotal。管理者と主な職制の職制長）
  const costMembers = members.filter((m) => m.kind === "primary" && canViewPersonCost(actor, { memberId: m.id, primaryShokuseiId: m.primaryShokuseiId }));
  const costs = costMembers.length > 0 ? await loadPersonCosts(costMembers.map((m) => m.id), today) : null;
  const costRows = costs
    ? costMembers.flatMap((m) => {
        const cost = costs.get(m.id);
        return cost ? [{ id: m.id, name: m.name, handle: handles.get(m.id) ?? null, cost }] : [];
      })
    : [];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        {members.length} 人（主な職制 {primaryCount} 人・兼務 {members.length - primaryCount} 人）。人件費は主な職制の人だけで数えます。
      </p>
      <Table
        head={
          <tr>
            <Th>名前</Th>
            <Th>所属</Th>
            <Th>役割</Th>
            <Th>上長</Th>
            <Th>グレード</Th>
            <Th>入社日</Th>
          </tr>
        }
      >
        {members.map((m) => {
          const handle = handles.get(m.id);
          return (
            <tr key={m.id}>
              <Td className="font-medium">{handle ? <Link href={`/${handle}`}>{m.name}</Link> : m.name}</Td>
              <Td>{m.kind === "primary" ? "主な職制" : "兼務"}</Td>
              <Td>{ROLE_LABEL[m.role]}</Td>
              <Td>{m.leadName ?? "—"}</Td>
              <Td>{can(actor, "talent.viewGrade", { memberId: m.id }) ? (currentGrade(changes.filter((c) => c.memberId === m.id), today) ?? "—") : null}</Td>
              <Td className="tabular-nums">{formatDate(m.hireDate, { withYear: true })}</Td>
            </tr>
          );
        })}
      </Table>
      {costRows.length > 0 ? (
        <section className="mt-6 flex flex-col gap-3" aria-label="かかっている金額">
          <h3>かかっている金額</h3>
          <PersonCostTable rows={costRows} total={sumPersonCosts(costRows.map((r) => r.cost))} />
        </section>
      ) : null}
    </div>
  );
}

async function GanttTab({
  actor,
  projects,
  members,
  companyName,
  today,
  zoomRaw,
  sort,
}: {
  actor: Awaited<ReturnType<typeof requireActorPage>>;
  projects: Awaited<ReturnType<typeof loadVisibleProjects>>;
  members: readonly { id: number; name: string; isExternal: boolean }[];
  companyName: (id: number | null) => string | null;
  today: string;
  zoomRaw: string | null;
  sort: SortSpec;
}) {
  const tasks = await loadTasks(projects.map((p) => p.id));
  const rows = ganttRowsFor(actor, { groups: null, projects, tasks, members, companyName, today });
  // 並びは表タブと同じ（人ごとに覚える）。表の見出しでも、ここの「並び」でも変えられる
  return (
    <Gantt
      rows={rows}
      today={today}
      initialZoom={zoomRaw && ZOOMS.has(zoomRaw) ? (zoomRaw as GanttZoom) : "week"}
      syncZoomToUrl
      toolbarExtra={<GanttSort action={setUserSort} table="dbProjects" sort={sort} />}
    />
  );
}

async function CalendarTab({
  actor,
  filter,
  month,
  today,
  hrefFor,
}: {
  actor: Awaited<ReturnType<typeof requireActorPage>>;
  filter: Parameters<typeof loadCalendarEvents>[1];
  month: string;
  today: string;
  hrefFor: (m: string) => string;
}) {
  const events = await loadCalendarEvents(actor, filter, calendarRange(month), today);
  return <MonthCalendar month={month} events={events} today={today} hrefFor={hrefFor} />;
}

async function OrdersTab({
  actor,
  shokuseiId,
  masters,
}: {
  actor: Awaited<ReturnType<typeof requireActorPage>>;
  shokuseiId: number;
  masters: Awaited<ReturnType<typeof loadMasters>>;
}) {
  const sort: SortSpec = await getUserSort("dbOrders", actor.id);
  const rank = <T extends { id: number }>(list: T[], id: number | null) => (id === null ? null : list.findIndex((x) => x.id === id));
  const rows = sortRows(
    await loadReceivedOrders(actor, shokuseiId),
    {
      requester: (r) => rank(masters.shokusei, r.requesterShokuseiId),
      company: (r) => rank(masters.companies, r.project.companyId),
      project: (r) => r.project.name,
      task: (r) => r.task.title,
      response: (r) => ORDER_RESPONSES.indexOf(orderResponseOf(r.task)),
      assignee: (r) => masters.members.find((m) => m.id === r.task.assigneeMemberId)?.name ?? null,
      amount: (r) => r.task.orderAmount,
      dueDate: (r) => r.task.dueDate,
      status: (r) => (TASK_STATUSES as readonly string[]).indexOf(r.task.status),
      accepted: (r) => r.task.acceptedAt,
    },
    sort,
  );
  const sth = { action: setUserSort, table: "dbOrders", sort } as const;
  if (rows.length === 0) {
    return <EmptyState title="受けたオーダーはありません" description="他の職制のプロジェクトで、この職制に頼まれたタスクがここに並びます。" />;
  }
  const name = <T extends { id: number; name: string }>(list: T[], id: number | null) => list.find((x) => x.id === id)?.name ?? "—";
  return (
    <Table
      head={
        <tr>
          <SortTh {...sth} column="requester">依頼元</SortTh>
          <SortTh {...sth} column="company">会社</SortTh>
          <SortTh {...sth} column="project">プロジェクト</SortTh>
          <SortTh {...sth} column="task">タスク</SortTh>
          <SortTh {...sth} column="response">返事</SortTh>
          <SortTh {...sth} column="assignee">担当</SortTh>
          <SortTh {...sth} column="amount" num>合意金額</SortTh>
          <SortTh {...sth} column="dueDate">締め切り</SortTh>
          <SortTh {...sth} column="status">状態</SortTh>
          <SortTh {...sth} column="accepted">検収</SortTh>
        </tr>
      }
    >
      {rows.map(({ task: t, project: p, requesterShokuseiId }) => (
        <tr key={t.id}>
          <Td className="whitespace-nowrap">
            {name(masters.shokusei, requesterShokuseiId)}
            {t.parentTaskId !== null ? <div className="text-xs text-muted">再依頼（元請け {name(masters.shokusei, p.shokuseiId)}）</div> : null}
          </Td>
          <Td className="whitespace-nowrap">{name(masters.companies, p.companyId)}</Td>
          <Td>
            <Link href={`/p/${p.id}`} className="underline underline-offset-4">
              <ItemIcon icon={p.icon} className="mr-1 inline align-[-2px]" />
              {p.name}
            </Link>
          </Td>
          <Td>
            <ItemIcon icon={t.icon} className="mr-1 inline align-[-2px]" />
            {t.title}
          </Td>
          <Td>
            {(() => {
              const r = orderResponseOf(t);
              return r === "none" || t.status === "canceled" ? (
                "—"
              ) : (
                <OrderResponseControls
                  taskId={t.id}
                  title={t.title}
                  response={r}
                  returnNote={t.returnNote}
                  canRespond={t.receiverShokuseiId !== null && can(actor, "task.respondOrder", { receiverShokuseiId: t.receiverShokuseiId })}
                />
              );
            })()}
          </Td>
          <Td>
            {name(masters.members, t.assigneeMemberId)}
            {orderResponseOf(t) === "received" ? (
              <div className="text-xs text-muted">{t.assigneeMemberId !== null ? "このオーダーの主" : "担当が未定"}</div>
            ) : null}
          </Td>
          <Td num>{t.orderAmount !== null ? formatYen(t.orderAmount) : "未定"}</Td>
          <Td className="num text-left">{formatDate(t.dueDate, { withYear: true })}</Td>
          <Td>
            <ReceivedStatus
              taskId={t.id}
              status={t.status}
              editable={
                t.receiverShokuseiId !== null &&
                can(actor, "task.workReceived", { receiverShokuseiId: t.receiverShokuseiId, assigneeMemberId: t.assigneeMemberId })
              }
            />
          </Td>
          <Td>{t.acceptedAt ? <Badge tone="success">検収 {formatDate(t.acceptedAt)}</Badge> : <Badge tone="warning">未検収</Badge>}</Td>
        </tr>
      ))}
    </Table>
  );
}
