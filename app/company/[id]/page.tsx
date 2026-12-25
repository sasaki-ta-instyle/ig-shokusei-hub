/**
 * 会社DB（/company/[id]）。会社のタスク表（Google スプレッドシート）の写しを見るだけのページ（spec「会社DB」）。
 * 写しは毎朝の読み込み（/api/cron/sheet-sync・lib/sheets/sync.ts）が入れ替える。ここからは何も書かない。
 * タブ：プロジェクト（大分類ごと）／タスク／ガント（?tab=。並びは職制 DB と同じく 表 → ガント）。
 * 絞り込み（タスク・ガント）：状態（既定は完了・停止を隠す）・担当（自分も）・PJ。URL に持ち、タブを行き来しても保つ。
 * 表は見出しで、ガントは「並び」で並べ替えられる。並びは人ごとに覚える（lib/user-sort.ts。キーは companyProjects / companyTasks / companyGantt）。
 * プロジェクトの表とガントは大分類のまとまりの中で並ぶ（大分類の順はスプレッドシートの順）。部品と置き方は職制 DB（app/db/[code]）にそろえる。
 * 権限は company.view（見られる職制を決めていなければ社員は全員。決めていればその職制の人と管理者・代表）。会社DB には書かない。
 * プロジェクトの表の「職制で」は職制DB とのつながり（spec §11「職制DB とつなぐ」）：受けた（仮想プロジェクトへのリンク）／受ける（company.linkProject の人だけ）／まだ／—（職制が一致しない）。
 * メンバーに一致した人は人のページへのリンクで出し、一致しない名前はシートの文字のまま出す。
 */
import "@/app/p/_components/hub.css";
import "./company.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, isNull } from "drizzle-orm";
import { ArrowSquareOut } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, EmptyState, PageHeader, SortTh, Table, Tabs, Td, Th } from "@/components/ui";
import { resyncCompanySheet } from "./actions";
import { Gantt, type GanttZoom } from "@/components/gantt/Gantt";
import { GanttSort } from "@/components/gantt/GanttSort";
import { setUserSort } from "@/lib/actions/user-sort";
import { getUserSort } from "@/lib/user-sort";
import { sortRows, type SortSpec } from "@/lib/table-sort";
import { Filters } from "@/app/p/_components/Filters";
import { idParam, param } from "@/app/p/_lib/data";
import { assertCan, can } from "@/lib/authz";
import { getActor, requireActorPage } from "@/lib/session";
import { loadExternalCompany } from "@/lib/external-data";
import { ExternalCompanyDb } from "@/app/_components/external/ExternalViews";
import { todayIso } from "@/lib/dates";
import { formatDate, formatDateTime } from "@/lib/format";
import { loadPageHandles } from "@/lib/talent/queries";
import { linkKey, loadActiveLinks, loadCompanyDb } from "@/lib/sheets/queries";
import { companyDbRef } from "@/lib/sheets/access";
import { loadMasters } from "@/app/p/_lib/data";
import { defaultOwnerId, ownerCandidates } from "@/app/p/_lib/owners";
import { ReceiveForm } from "../_components/ReceiveForm";
import { spreadsheetUrl } from "@/lib/sheets/sheet-id";
import { orgColorClass, shokuseiColorKey } from "@/lib/org/colors";
import { makeNameMatcher, splitPeople } from "@/lib/sheets/names";
import { nameWithExternal } from "@/lib/master-labels";
import { companyProjectSortGetters, companyTaskSortGetters, groupedInOrder, type PersonLabel } from "@/lib/sheets/sort";
import { COMPANY_GANTT_SORT_OPTIONS, buildCompanyGanttRows, companyGanttSortGetters, sheetProjectRanges } from "@/lib/sheets/gantt";
import {
  ASSIGNEE_ME,
  ASSIGNEE_NAME_PREFIX,
  PJ_NONE,
  STATUS_ALL,
  countByProject,
  filterTasks,
  isClosed,
  isOverdue,
  parseTaskFilter,
  taskStatusTone,
  type TaskFilter,
} from "@/lib/sheets/view";
import type { SheetProject, SheetTask } from "@/db/schema";

const TABS = [
  { key: "projects", label: "プロジェクト" },
  { key: "tasks", label: "タスク" },
  { key: "gantt", label: "ガント" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const TAB_KEYS: ReadonlySet<string> = new Set(TABS.map((t) => t.key));
const ZOOMS: ReadonlySet<string> = new Set(["day", "week", "month"]);
/** タブを行き来しても保つ絞り込み。 */
const FILTER_KEYS = ["status", "assignee", "pj"] as const;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = idParam((await params).id);
  // 見てよい会社の名前だけ title に出す
  const actor = await getActor();
  const loaded = id === null ? null : await loadCompanyDb(id);
  const data = loaded && can(actor, "company.view", companyDbRef(loaded.company)) ? loaded : null;
  const title = `${data?.company.name ?? "会社"} 会社DB | 職制ハブ`;
  return { title, openGraph: { title } };
}

/** isExternal は members.is_external（外部の印はこれだけで決める。メンバーに一致しない名前は外部扱いにしない）。 */
type Person = { id: number; name: string; isExternal: boolean; handle: string | null };

/** ハブのメンバーに一致した人は人のページへのリンク（ページが無ければ名前だけ）、一致しない名前はシートの文字。 */
function PersonName({ memberId, raw, people }: { memberId: number | null; raw: string | null; people: Map<number, Person> }) {
  const p = memberId === null ? undefined : people.get(memberId);
  if (!p) return <>{raw ?? "—"}</>;
  return p.handle ? (
    <Link href={`/${p.handle}`} className="relative z-10 font-medium underline underline-offset-4">
      {p.name}
    </Link>
  ) : (
    <span className="font-medium">{p.name}</span>
  );
}

export default async function CompanyDbPage({ params, searchParams }: Props) {
  // 外部の人も入れる（見てよい会社だけ。関わるプロジェクト・タスクだけを読むだけの ExternalCompanyDb で出す）
  const actor = await requireActorPage({ allowExternal: true });
  if (actor.isExternal) {
    const id = idParam((await params).id);
    const view = id === null ? null : await loadExternalCompany(actor, id);
    if (!view) notFound();
    return <ExternalCompanyDb view={view} today={todayIso()} />;
  }
  assertCan(actor, "company.view", null);
  const companyId = idParam((await params).id);
  const data = companyId === null ? null : await loadCompanyDb(companyId);
  // 見られる職制を決めた会社DB は、見てよくない人には無いものとして出す（会社名も出さない）
  if (!data || !can(actor, "company.view", companyDbRef(data.company))) notFound();
  const { company, sync, projects, tasks } = data;
  const sp = await searchParams;
  const tabRaw = param(sp, "tab");
  const tab: TabKey = tabRaw && TAB_KEYS.has(tabRaw) ? (tabRaw as TabKey) : "projects";
  const today = todayIso();

  const [shokuseiRows, memberRows, handles, links, masters] = await Promise.all([
    db
      .select({ id: schema.shokusei.id, name: schema.shokusei.name, color: schema.shokusei.color, sortOrder: schema.shokusei.sortOrder })
      .from(schema.shokusei)
      .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    db
      .select({ id: schema.members.id, name: schema.members.name, isExternal: schema.members.isExternal })
      .from(schema.members)
      .where(isNull(schema.members.archivedAt))
      .orderBy(asc(schema.members.sortOrder), asc(schema.members.id)),
    loadPageHandles(),
    loadActiveLinks([company.id]),
    tab === "projects" ? loadMasters() : Promise.resolve(null),
  ]);
  /** 「職制で」の列（プロジェクトの表だけ）。 */
  const linkCell = (p: SheetProject) => {
    const link = links.get(linkKey(company.id, p.pjId));
    if (link) return <LinkedMark projectId={link.projectId} />;
    if (p.shokuseiId === null) return <span className="text-muted">—</span>;
    if (!masters || !can(actor, "company.linkProject", { shokuseiId: p.shokuseiId })) return <span className="text-xs text-muted">まだ</span>;
    const owners = ownerCandidates(masters.members.filter((m) => !m.isExternal), p.shokuseiId);
    return <ReceiveForm companyId={company.id} pjId={p.pjId} owners={owners} defaultOwnerId={defaultOwnerId(owners.leads, actor.id)} />;
  };
  const people = new Map<number, Person>(memberRows.map((m) => [m.id, { ...m, handle: handles.get(m.id) ?? null }]));
  const shokuseiById = new Map<number, ShokuseiInfo>(shokuseiRows.map((s, i) => [s.id, { name: s.name, color: s.color, rank: i }]));
  const personLabel: PersonLabel = (memberId, raw) => (memberId === null ? null : people.get(memberId)?.name) ?? raw;
  const canSeeDetail = can(actor, "master.view", null);
  const canResync = can(actor, "master.edit", null);
  const base = `/company/${company.id}`;
  const keep = (extra: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const k of FILTER_KEYS) {
      const v = param(sp, k);
      if (v) q.set(k, v);
    }
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    return `${base}?${q.toString()}`;
  };
  const filter = parseTaskFilter({ status: param(sp, "status"), assignee: param(sp, "assignee"), pj: param(sp, "pj") });

  return (
    <div className="hub-page">
      <div>
        <PageHeader
          eyebrow="会社 DB"
          title={company.name}
          description="このページはスプレッドシートの内容を毎朝 8:00 に映しています。直すときはスプレッドシートで。"
          actions={
            <div className="flex flex-wrap items-center justify-end gap-3">
              {canResync ? (
                <ActionForm action={resyncCompanySheet} submitLabel="今すぐ読み込む" submitVariant="secondary" submitSize="md">
                  <input type="hidden" name="companyId" value={company.id} />
                </ActionForm>
              ) : null}
              <a href={spreadsheetUrl(company.taskSheetId)} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
                スプレッドシートで開く
                <ArrowSquareOut size={16} />
              </a>
            </div>
          }
        />
        <div className="flex flex-col gap-4">
          <SyncStatus sync={sync} canSeeDetail={canSeeDetail} isAdmin={canResync} />
          <Tabs ariaLabel="表示の切り替え" active={tab} items={TABS.map((t) => ({ key: t.key, label: t.label, href: keep({ tab: t.key }) }))} />
          {tab === "projects" ? null : <TaskFilters projects={projects} tasks={tasks} people={people} />}
        </div>
      </div>

      {tab === "projects" ? (
        <ProjectsTab
          projects={projects}
          shokuseiById={shokuseiById}
          tasks={tasks}
          people={people}
          personLabel={personLabel}
          today={today}
          keep={keep}
          linkCell={linkCell}
          sort={await getUserSort("companyProjects", actor.id)}
        />
      ) : null}
      {tab === "tasks" ? (
        <TasksTab
          projects={projects}
          shokuseiById={shokuseiById}
          tasks={tasks}
          people={people}
          personLabel={personLabel}
          today={today}
          actorId={actor.id}
          filter={filter}
          sort={await getUserSort("companyTasks", actor.id)}
        />
      ) : null}
      {tab === "gantt" ? (
        <GanttTab
          projects={projects}
          shokuseiById={shokuseiById}
          tasks={tasks}
          people={people}
          personLabel={personLabel}
          today={today}
          actorId={actor.id}
          filter={filter}
          keep={keep}
          zoomRaw={param(sp, "zoom")}
          sort={await getUserSort("companyGantt", actor.id)}
        />
      ) : null}
    </div>
  );
}

/** タスク・ガントの絞り込み。選択肢は写しにある値から作る。 */
function TaskFilters({ projects, tasks, people }: { projects: SheetProject[]; tasks: SheetTask[]; people: Map<number, Person> }) {
  const statuses = [...new Set(tasks.map((t) => t.status).filter((s): s is string => s !== null))];
  const assigneeIds = new Set(tasks.map((t) => t.assigneeMemberId).filter((id): id is number => id !== null));
  const assigneeMembers = [...people.values()].filter((p) => assigneeIds.has(p.id));
  const otherNames = [...new Set(tasks.filter((t) => t.assigneeMemberId === null && t.assigneeName !== null).map((t) => t.assigneeName!))];
  const hasNoPj = tasks.some((t) => t.pjId === null);
  return (
    <Filters
      fields={[
        {
          name: "status",
          label: "状態",
          placeholder: "完了・停止を隠す",
          options: [{ value: STATUS_ALL, label: "すべて" }, ...statuses.map((s) => ({ value: s, label: s }))],
        },
        {
          name: "assignee",
          label: "担当",
          placeholder: "すべて",
          options: [
            { value: ASSIGNEE_ME, label: "自分" },
            ...assigneeMembers.map((m) => ({ value: String(m.id), label: nameWithExternal(m.name, m.isExternal) })),
            ...otherNames.map((n) => ({ value: `${ASSIGNEE_NAME_PREFIX}${n}`, label: `${n}（メンバー外）` })),
          ],
        },
        {
          name: "pj",
          label: "PJ",
          placeholder: "すべて",
          options: [...projects.map((p) => ({ value: p.pjId, label: `${p.pjId} ${p.name}` })), ...(hasNoPj ? [{ value: PJ_NONE, label: "PJなし" }] : [])],
        },
      ]}
    />
  );
}

function SyncStatus({
  sync,
  canSeeDetail,
  isAdmin,
}: {
  sync: NonNullable<Awaited<ReturnType<typeof loadCompanyDb>>>["sync"];
  canSeeDetail: boolean;
  /** 管理者（master.edit）。職制DB への反映を止めた・失敗した知らせは管理者に出す。 */
  isAdmin: boolean;
}) {
  if (!sync) return <p className="text-sm text-muted">まだ読み込んでいません。次の朝 8:00 に読み込みます。</p>;
  const notes = [...(sync.counts.warnings ?? [])];
  const unmatched = sync.counts.unmatchedNames ?? [];
  const unmatchedShokusei = sync.counts.unmatchedShokusei ?? [];
  return (
    <div className="flex flex-col gap-2">
      {sync.ok ? null : (
        <p className="notice notice-error">
          最後の読み込みに失敗しました（{formatDateTime(sync.syncedAt)}）。
          {sync.lastOkAt ? `表示しているのは ${formatDateTime(sync.lastOkAt)} に読み込んだ内容です。` : "まだ一度も読み込めていません。"}
          {canSeeDetail && sync.error ? <span className="mt-1 block text-xs">{sync.error}</span> : null}
        </p>
      )}
      {isAdmin && sync.linkStatus === "held" ? (
        <p className="notice notice-warning">
          今日は会社DB が大きく変わったので、職制DB への反映を止めました（{sync.linkAffected ?? 0} 件）。中身を確かめてから「今すぐ読み込む」を押すと反映します。
        </p>
      ) : null}
      {isAdmin && sync.linkStatus === "failed" ? (
        <p className="notice notice-error">
          職制DB への反映に失敗しました（{sync.linkSyncedAt ? formatDateTime(sync.linkSyncedAt) : "—"}）。会社DB の表示は最新です。
          {sync.linkError ? <span className="mt-1 block text-xs">{sync.linkError}</span> : null}
        </p>
      ) : null}
      {sync.lastOkAt ? <p className="text-sm text-muted">最後に読み込んだ日時：{formatDateTime(sync.lastOkAt)}</p> : null}
      {canSeeDetail && (notes.length > 0 || unmatched.length > 0 || unmatchedShokusei.length > 0) ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">読み込みの注意</summary>
          <div className="mt-2 flex flex-col gap-2 rounded-[var(--r-md)] bg-surface p-4">
            {unmatched.length > 0 ? <p>メンバーに一致しなかった名前：{unmatched.join("、")}</p> : null}
            {unmatchedShokusei.length > 0 ? <p>職制に一致しなかった文字：{unmatchedShokusei.join("、")}</p> : null}
            {notes.length > 0 ? (
              <ul className="list-disc pl-5">
                {notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function ProjectsTab({
  projects,
  shokuseiById,
  tasks,
  people,
  personLabel,
  today,
  keep,
  linkCell,
  sort,
}: {
  projects: SheetProject[];
  shokuseiById: ReadonlyMap<number, ShokuseiInfo>;
  tasks: SheetTask[];
  people: Map<number, Person>;
  personLabel: PersonLabel;
  today: string;
  keep: (extra: Record<string, string>) => string;
  linkCell: (p: SheetProject) => React.ReactNode;
  sort: SortSpec;
}) {
  if (projects.length === 0) return <EmptyState title="プロジェクトがありません" description="スプレッドシートを読み込むとここに並びます。" />;
  const counts = countByProject(tasks, today);
  // 職制は職制ハブの並び順で並べる（一致しない文字は後ろに、文字で）
  const getters = companyProjectSortGetters<SheetProject>(counts, personLabel, (p) => {
    const s = p.shokuseiId === null ? undefined : shokuseiById.get(p.shokuseiId);
    return s ? s.rank : p.shokuseiLabel === null ? null : 10_000 + p.shokuseiLabel.charCodeAt(0);
  });
  // 大分類のまとまりの中で並べる（大分類の順はスプレッドシートの順）
  const groups = groupedInOrder(projects, (p) => p.division, (rows) => sortRows(rows, getters, sort));
  const sth = { action: setUserSort, table: "companyProjects", sort } as const;
  return (
    <div className="flex flex-col gap-8">
      {groups.map((g) => (
        <section key={g.key ?? ""} className="flex flex-col gap-3" aria-label={g.key ?? "大分類なし"}>
          <h3>{g.key ?? "大分類なし"}</h3>
          <Table
            head={
              <tr>
                <SortTh {...sth} column="pjId">PJ ID</SortTh>
                <SortTh {...sth} column="name">プロジェクト</SortTh>
                <Th>ゴール</Th>
                <SortTh {...sth} column="owner">責任者</SortTh>
                <SortTh {...sth} column="shokusei">職制</SortTh>
                <Th>職制で</Th>
                <SortTh {...sth} column="open" num>未完了</SortTh>
                <SortTh {...sth} column="overdue" num>期日切れ</SortTh>
                <SortTh {...sth} column="noDue" num>期日なし</SortTh>
                <SortTh {...sth} column="status">状態</SortTh>
              </tr>
            }
          >
            {g.rows.map((p) => {
              const c = counts.get(p.pjId) ?? { open: 0, overdue: 0, noDue: 0 };
              // 絞り込み（担当など）は保ち、PJ をこのプロジェクトに。未完了が無ければ状態を「すべて」に
              const href = keep({ tab: "tasks", pj: p.pjId, ...(c.open === 0 ? { status: STATUS_ALL } : {}) });
              return (
                <tr key={p.id} className="relative">
                  <Td className="whitespace-nowrap tabular-nums">{p.pjId}</Td>
                  <Td className="min-w-48">
                    {/* 行のどこを押してもこのプロジェクトのタスクへ（人の名前のリンクは上に重ねる） */}
                    <Link href={href} className="font-medium underline underline-offset-4 after:absolute after:inset-0">
                      {p.name || "（名前なし）"}
                    </Link>
                  </Td>
                  <Td className="max-w-80 text-xs">
                    <span className="line-clamp-3">{p.goal ?? "—"}</span>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <PersonName memberId={p.ownerMemberId} raw={p.ownerName} people={people} />
                  </Td>
                  <Td className="whitespace-nowrap">
                    <ShokuseiTag info={p.shokuseiId === null ? undefined : shokuseiById.get(p.shokuseiId)} raw={p.shokuseiLabel} />
                  </Td>
                  <Td className="whitespace-nowrap">{linkCell(p)}</Td>
                  <Td num>{c.open}</Td>
                  {/* 色は中の span に付ける（.table td の文字色に上書きされないように） */}
                  <Td num>{c.overdue > 0 ? <span className="font-semibold text-error">{c.overdue}</span> : c.overdue}</Td>
                  <Td num>{c.noDue}</Td>
                  <Td>{p.status ? <Badge tone={taskStatusTone(p.status)}>{p.status}</Badge> : <span className="text-muted">—</span>}</Td>
                </tr>
              );
            })}
          </Table>
        </section>
      ))}
    </div>
  );
}

function TasksTab({
  projects,
  shokuseiById,
  tasks,
  people,
  personLabel,
  today,
  actorId,
  filter,
  sort,
}: {
  projects: SheetProject[];
  shokuseiById: ReadonlyMap<number, ShokuseiInfo>;
  tasks: SheetTask[];
  people: Map<number, Person>;
  personLabel: PersonLabel;
  today: string;
  actorId: number;
  filter: TaskFilter;
  sort: SortSpec;
}) {
  const shown = sortRows(filterTasks(tasks, filter, actorId), companyTaskSortGetters<SheetTask>(personLabel), sort);
  const projectOf = new Map(projects.map((p) => [p.pjId, p] as const));
  const sth = { action: setUserSort, table: "companyTasks", sort } as const;

  // 関わる人：シートの名前ごとに、取り込みで一致した人ならリンク、ほかは文字のまま
  const matcher = makeNameMatcher([...people.values()]);
  const collaborators = (t: SheetTask) => {
    const names = splitPeople(t.collaboratorsText);
    if (names.length === 0) return "—";
    return names.map((name, i) => {
      const id = matcher(name);
      const memberId = id !== null && t.collaboratorMemberIds.includes(id) ? id : null;
      return (
        <span key={i}>
          {i > 0 ? "、" : null}
          <PersonName memberId={memberId} raw={name} people={people} />
        </span>
      );
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        {shown.length} 件（全 {tasks.length} 件）
      </p>
      {shown.length === 0 ? (
        <EmptyState title="タスクがありません" description="絞り込みを変えると出てくるかもしれません（状態の既定は完了・停止を隠しています）。" />
      ) : (
        <Table
          head={
            <tr>
              <SortTh {...sth} column="taskNo">No.</SortTh>
              <SortTh {...sth} column="pj">PJ</SortTh>
              <SortTh {...sth} column="title">タスク</SortTh>
              <Th>完了要件</Th>
              <SortTh {...sth} column="assignee">担当</SortTh>
              <Th>関わる人</Th>
              <SortTh {...sth} column="priority">優先度</SortTh>
              <SortTh {...sth} column="startDate">開始</SortTh>
              <SortTh {...sth} column="dueDate">期日</SortTh>
              <SortTh {...sth} column="status">状態</SortTh>
              <Th>遅れ</Th>
              <Th>備考</Th>
            </tr>
          }
        >
          {shown.map((t) => {
            const p = t.pjId === null ? undefined : projectOf.get(t.pjId);
            const overdue = isOverdue(t, today);
            return (
              <tr key={t.id}>
                <Td className="whitespace-nowrap tabular-nums">{t.taskNo || "—"}</Td>
                <Td className="min-w-32 text-xs">
                  {t.pjId === null ? (
                    <span className="text-muted">PJなし</span>
                  ) : (
                    <>
                      <span className="tabular-nums">{t.pjId}</span>
                      {p ? <div className="text-muted">{p.name}</div> : null}
                      {p && p.shokuseiId !== null && shokuseiById.has(p.shokuseiId) ? (
                        <div className="mt-1">
                          <ShokuseiTag info={shokuseiById.get(p.shokuseiId)} raw={p.shokuseiLabel} />
                        </div>
                      ) : null}
                    </>
                  )}
                </Td>
                <Td className="min-w-56">{t.title || "—"}</Td>
                <Td className="max-w-72 text-xs">
                  <span className="line-clamp-3">{t.doneCriteria ?? "—"}</span>
                </Td>
                <Td className="whitespace-nowrap">
                  <PersonName memberId={t.assigneeMemberId} raw={t.assigneeName} people={people} />
                </Td>
                <Td className="text-xs">{collaborators(t)}</Td>
                <Td className="whitespace-nowrap">{t.priority ?? "—"}</Td>
                <Td className="num text-left">{formatDate(t.startDate, { withYear: true })}</Td>
                <Td className="num text-left">
                  {overdue ? (
                    <span className="font-semibold text-error">
                      {formatDate(t.dueDate, { withYear: true })}
                      <span className="block text-xs">期日切れ</span>
                    </span>
                  ) : (
                    formatDate(t.dueDate, { withYear: true })
                  )}
                </Td>
                <Td className="whitespace-nowrap">
                  {t.status ? <Badge tone={taskStatusTone(t.status)}>{t.status}</Badge> : <span className="text-muted">—</span>}
                  {isClosed(t) && t.inArchiveTab ? <div className="text-xs text-muted">完了・停止のタブ</div> : null}
                </Td>
                <Td className="whitespace-nowrap">{t.delayText ?? "—"}</Td>
                <Td className="max-w-72 text-xs">
                  <span className="line-clamp-3 whitespace-pre-line" title={t.note ?? undefined}>
                    {t.note ?? "—"}
                  </span>
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}

/** ガント：大分類 → プロジェクト → タスク。部品は全体ガント・職制 DB と同じ。読み取り専用なので動かせない。 */
function GanttTab({
  projects,
  shokuseiById,
  tasks,
  people,
  personLabel,
  today,
  actorId,
  filter,
  keep,
  zoomRaw,
  sort,
}: {
  projects: SheetProject[];
  shokuseiById: ReadonlyMap<number, ShokuseiInfo>;
  tasks: SheetTask[];
  people: Map<number, Person>;
  personLabel: PersonLabel;
  today: string;
  actorId: number;
  filter: TaskFilter;
  keep: (extra: Record<string, string>) => string;
  zoomRaw: string | null;
  sort: SortSpec;
}) {
  const shown = filterTasks(tasks, filter, actorId);
  const ranges = sheetProjectRanges(shown);
  const isExternal = (memberId: number | null) => memberId !== null && people.get(memberId)?.isExternal === true;
  const sorted = sortRows(projects, companyGanttSortGetters<SheetProject>(ranges), sort);
  const rows = buildCompanyGanttRows({
    projects: sorted.map((p) => ({
      id: p.id,
      pjId: p.pjId,
      name: p.name,
      division: p.division,
      status: p.status,
      sortOrder: p.sortOrder,
      // 職制は名前の前の色の点で出す（横の文字は短く保つ）
      sublabel: [p.pjId, personLabel(p.ownerMemberId, p.ownerName)].filter(Boolean).join("・"),
      external: isExternal(p.ownerMemberId),
      color: p.shokuseiId === null ? null : (shokuseiById.get(p.shokuseiId)?.color ?? null),
    })),
    tasks: shown.map((t) => ({
      id: t.id,
      pjId: t.pjId,
      title: t.title,
      startDate: t.startDate,
      dueDate: t.dueDate,
      status: t.status,
      inArchiveTab: t.inArchiveTab,
      sublabel: personLabel(t.assigneeMemberId, t.assigneeName) ?? undefined,
      external: isExternal(t.assigneeMemberId),
    })),
    today,
    projectHref: (pjId) => keep({ tab: "tasks", pj: pjId ?? PJ_NONE }),
  });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        タスクのバーは開始〜期日（期日だけならその 1 日）。期日の無いタスクはバーを出しません。プロジェクトのバーはタスクの範囲です。名前を押すとそのプロジェクトのタスクを開きます。
      </p>
      <Gantt
        rows={rows}
        today={today}
        initialZoom={zoomRaw && ZOOMS.has(zoomRaw) ? (zoomRaw as GanttZoom) : "week"}
        syncZoomToUrl
        emptyLabel="条件に合うタスクがありません（状態の既定は完了・停止を隠しています）"
        toolbarExtra={<GanttSort action={setUserSort} table="companyGantt" sort={sort} options={COMPANY_GANTT_SORT_OPTIONS} />}
      />
    </div>
  );
}

/** 職制ハブの職制（会社DB の「職制」の文字を職制ハブの職制に当てたもの）。rank は職制ハブの並び順。 */
type ShokuseiInfo = { name: string; color: string; rank: number };

/** 職制：職制ハブの名前と色の点。職制ハブの職制に当たらない文字はそのまま薄く出す。 */
function ShokuseiTag({ info, raw }: { info: ShokuseiInfo | undefined; raw: string | null }) {
  if (!info) return raw ? <span className="text-xs text-muted">{raw}</span> : <span className="text-muted">—</span>;
  const key = shokuseiColorKey(info.color);
  return (
    <span className={`shokusei-tag ${key ? orgColorClass(key) : ""}`}>
      {key ? <span className="org-dot" aria-hidden /> : null}
      {info.name}
    </span>
  );
}

/** 受けた：職制DB の仮想プロジェクトへのリンク（行のリンクより上に重ねる）。 */
function LinkedMark({ projectId }: { projectId: number }) {
  return (
    <Link href={`/p/${projectId}`} className="relative z-10 text-sm font-medium underline underline-offset-4">
      受けた
    </Link>
  );
}
