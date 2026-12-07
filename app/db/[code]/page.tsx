/**
 * 職制 DB（spec §5 /db/[code]）。タブ：表／ボード／ガント／カレンダー／受けたオーダー（?tab=）。
 * 絞り込み：ステータス（既定はアーカイブ以外）・会社・メンバー（URL に保持）。
 * 一覧に出すのは can(actor, "project.view") が true のものだけ（非公開を漏らさない）。新規作成は project.create の人だけ。
 */
import "@/app/p/_components/hub.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { ArrowSquareOut, LockSimple } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { Badge, EmptyState, PageHeader, Table, Tabs, Td, Th } from "@/components/ui";
import { Gantt, type GanttZoom } from "@/components/gantt/Gantt";
import { can } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { todayIso } from "@/lib/dates";
import { formatDate, formatYen } from "@/lib/format";
import { PROJECT_STATUS, PROJECT_STATUSES, parseProjectStatus, type ProjectStatus } from "@/lib/status";
import { idParam, loadMasters, loadReceivedOrders, loadTasks, loadVisibleProjects, param, refOf } from "@/app/p/_lib/data";
import { ganttRowsFor } from "@/app/p/_lib/gantt";
import { calendarRange, loadCalendarEvents, parseMonth } from "@/app/p/_lib/calendar";
import { Filters } from "@/app/p/_components/Filters";
import { MonthCalendar } from "@/app/p/_components/MonthCalendar";
import { Board } from "./_components/Board";
import { NewProjectButton } from "./_components/NewProjectButton";
import { ReceivedStatus } from "./_components/ReceivedStatus";

const TABS = [
  { key: "table", label: "表" },
  { key: "board", label: "ボード" },
  { key: "gantt", label: "ガント" },
  { key: "calendar", label: "カレンダー" },
  { key: "orders", label: "受けたオーダー" },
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
  const s = await findShokusei((await params).code);
  const title = `${s?.name ?? "職制"} DB | 職制ハブ`;
  return { title, openGraph: { title } };
}

export default async function ShokuseiDbPage({ params, searchParams }: Props) {
  const actor = await requireActorPage();
  const s = await findShokusei((await params).code);
  if (!s) notFound();
  const sp = await searchParams;
  const tabRaw = param(sp, "tab");
  const tab: TabKey = tabRaw && TAB_KEYS.has(tabRaw) ? (tabRaw as TabKey) : "table";
  const statusRaw = param(sp, "status");
  const statuses: readonly ProjectStatus[] | "all" | null =
    statusRaw === "all" ? "all" : parseProjectStatus(statusRaw) ? [parseProjectStatus(statusRaw)!] : null;
  const companyId = idParam(param(sp, "company"));
  const memberId = idParam(param(sp, "member"));
  const today = todayIso();

  const masters = await loadMasters();
  const filter = { shokuseiId: s.id, companyId, memberId, statuses };
  const projects = tab === "orders" ? [] : await loadVisibleProjects(actor, filter);
  const companyName = (id: number | null) => masters.companies.find((c) => c.id === id)?.name ?? null;
  const memberName = (id: number | null) => masters.members.find((m) => m.id === id)?.name ?? null;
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
          description="この職制のプロジェクト。行を開くと本文・タスク・議事録のページになります。"
          actions={canCreate ? <NewProjectButton shokuseiId={s.id} companies={masters.companies} /> : null}
        />
        <div className="flex flex-col gap-4">
          <Tabs ariaLabel="表示の切り替え" active={tab} items={TABS.map((t) => ({ key: t.key, label: t.label, href: keep({ tab: t.key }) }))} />
          {tab !== "orders" ? (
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
                { name: "member", label: "メンバー", placeholder: "すべて", options: masters.members.map((m) => ({ value: String(m.id), label: m.name })) },
              ]}
            />
          ) : null}
        </div>
      </div>

      {tab === "table" ? (
        projects.length === 0 ? (
          <EmptyState title="プロジェクトがありません" description={canCreate ? "右上の「新規プロジェクト」から作れます。" : "絞り込みを変えると出てくるかもしれません。"} />
        ) : (
          <Table
            head={
              <tr>
                <Th>会社</Th>
                <Th>プロジェクト名</Th>
                <Th>ステータス</Th>
                <Th>メンバー</Th>
                <Th>終了日</Th>
                <Th>進捗</Th>
                <Th>KGI</Th>
                <Th>URL</Th>
              </tr>
            }
          >
            {projects.map((p) => (
              <tr key={p.id}>
                <Td className="whitespace-nowrap">{companyName(p.companyId) ?? "—"}</Td>
                <Td className="min-w-48">
                  <Link href={`/p/${p.id}`} className="font-medium underline underline-offset-4">
                    {p.isPrivate ? <LockSimple size={16} className="mr-1 inline" aria-label="非公開" /> : null}
                    {p.name}
                  </Link>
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
        <GanttTab actor={actor} projects={projects} memberName={memberName} companyName={companyName} today={today} zoomRaw={param(sp, "zoom")} />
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
    </div>
  );
}

async function GanttTab({
  actor,
  projects,
  memberName,
  companyName,
  today,
  zoomRaw,
}: {
  actor: Awaited<ReturnType<typeof requireActorPage>>;
  projects: Awaited<ReturnType<typeof loadVisibleProjects>>;
  memberName: (id: number | null) => string | null;
  companyName: (id: number | null) => string | null;
  today: string;
  zoomRaw: string | null;
}) {
  const tasks = await loadTasks(projects.map((p) => p.id));
  const rows = ganttRowsFor(actor, { groups: null, projects, tasks, memberName, companyName, today });
  return <Gantt rows={rows} today={today} initialZoom={zoomRaw && ZOOMS.has(zoomRaw) ? (zoomRaw as GanttZoom) : "week"} syncZoomToUrl />;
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
  const rows = await loadReceivedOrders(actor, shokuseiId);
  if (rows.length === 0) {
    return <EmptyState title="受けたオーダーはありません" description="他の職制のプロジェクトで、この職制に頼まれたタスクがここに並びます。" />;
  }
  const name = <T extends { id: number; name: string }>(list: T[], id: number | null) => list.find((x) => x.id === id)?.name ?? "—";
  return (
    <Table
      head={
        <tr>
          <Th>依頼元</Th>
          <Th>会社</Th>
          <Th>プロジェクト</Th>
          <Th>タスク</Th>
          <Th>担当</Th>
          <Th num>合意金額</Th>
          <Th>締め切り</Th>
          <Th>状態</Th>
          <Th>検収</Th>
        </tr>
      }
    >
      {rows.map(({ task: t, project: p }) => (
        <tr key={t.id}>
          <Td className="whitespace-nowrap">{name(masters.shokusei, p.shokuseiId)}</Td>
          <Td className="whitespace-nowrap">{name(masters.companies, p.companyId)}</Td>
          <Td>
            <Link href={`/p/${p.id}`} className="underline underline-offset-4">
              {p.name}
            </Link>
          </Td>
          <Td>{t.title}</Td>
          <Td>{name(masters.members, t.assigneeMemberId)}</Td>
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
