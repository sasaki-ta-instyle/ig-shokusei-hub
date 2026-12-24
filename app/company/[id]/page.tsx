/**
 * 会社DB（/company/[id]）。会社のタスク表（Google スプレッドシート）の写しを見るだけのページ（spec「会社DB」）。
 * 写しは毎朝の読み込み（/api/cron/sheet-sync・lib/sheets/sync.ts）が入れ替える。ここからは何も書かない。
 * タブ：プロジェクト（大分類ごと）／タスク（?tab=）。タスクの絞り込み：状態（既定は完了・停止を隠す）・担当（自分も）・PJ。
 * 権限は company.view（ログインしている人は全員）。職制のプロジェクト・タスク・PL とはつながない。
 * メンバーに一致した人は人のページへのリンクで出し、一致しない名前はシートの文字のまま出す。
 */
import "@/app/p/_components/hub.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, isNull } from "drizzle-orm";
import { ArrowSquareOut } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { Badge, EmptyState, PageHeader, Table, Tabs, Td, Th } from "@/components/ui";
import { Filters } from "@/app/p/_components/Filters";
import { idParam, param } from "@/app/p/_lib/data";
import { assertCan, can } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { todayIso } from "@/lib/dates";
import { formatDate, formatDateTime } from "@/lib/format";
import { loadPageHandles } from "@/lib/talent/queries";
import { loadCompanyDb } from "@/lib/sheets/queries";
import { spreadsheetUrl } from "@/lib/sheets/sheet-id";
import { makeNameMatcher, splitPeople } from "@/lib/sheets/names";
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
} from "@/lib/sheets/view";
import type { SheetProject, SheetTask } from "@/db/schema";

const TABS = [
  { key: "projects", label: "プロジェクト" },
  { key: "tasks", label: "タスク" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = idParam((await params).id);
  const data = id === null ? null : await loadCompanyDb(id);
  const title = `${data?.company.name ?? "会社"} 会社DB | 職制ハブ`;
  return { title, openGraph: { title } };
}

type Person = { id: number; name: string; handle: string | null };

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
  const actor = await requireActorPage();
  assertCan(actor, "company.view", null);
  const companyId = idParam((await params).id);
  const data = companyId === null ? null : await loadCompanyDb(companyId);
  if (!data) notFound();
  const { company, sync, projects, tasks } = data;
  const sp = await searchParams;
  const tab: TabKey = param(sp, "tab") === "tasks" ? "tasks" : "projects";
  const today = todayIso();

  const [memberRows, handles] = await Promise.all([
    db
      .select({ id: schema.members.id, name: schema.members.name })
      .from(schema.members)
      .where(isNull(schema.members.archivedAt))
      .orderBy(asc(schema.members.sortOrder), asc(schema.members.id)),
    loadPageHandles(),
  ]);
  const people = new Map<number, Person>(memberRows.map((m) => [m.id, { ...m, handle: handles.get(m.id) ?? null }]));
  const canSeeDetail = can(actor, "master.view", null);
  const base = `/company/${company.id}`;

  return (
    <div className="hub-page">
      <div>
        <PageHeader
          eyebrow="会社 DB"
          title={company.name}
          description="このページはスプレッドシートの内容を毎朝 8:00 に映しています。直すときはスプレッドシートで。"
          actions={
            <a href={spreadsheetUrl(company.taskSheetId)} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
              スプレッドシートで開く
              <ArrowSquareOut size={16} />
            </a>
          }
        />
        <SyncStatus sync={sync} canSeeDetail={canSeeDetail} />
        <div className="mt-6 flex flex-col gap-4">
          <Tabs ariaLabel="表示の切り替え" active={tab} items={TABS.map((t) => ({ key: t.key, label: t.label, href: `${base}?tab=${t.key}` }))} />
        </div>
      </div>

      {tab === "projects" ? (
        <ProjectsTab projects={projects} tasks={tasks} people={people} today={today} base={base} />
      ) : (
        <TasksTab projects={projects} tasks={tasks} people={people} today={today} actorId={actor.id} sp={sp} />
      )}
    </div>
  );
}

function SyncStatus({
  sync,
  canSeeDetail,
}: {
  sync: NonNullable<Awaited<ReturnType<typeof loadCompanyDb>>>["sync"];
  canSeeDetail: boolean;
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
  tasks,
  people,
  today,
  base,
}: {
  projects: SheetProject[];
  tasks: SheetTask[];
  people: Map<number, Person>;
  today: string;
  base: string;
}) {
  if (projects.length === 0) return <EmptyState title="プロジェクトがありません" description="スプレッドシートを読み込むとここに並びます。" />;
  const counts = countByProject(tasks, today);
  const groups: { division: string | null; rows: SheetProject[] }[] = [];
  for (const p of projects) {
    const g = groups.find((x) => x.division === p.division);
    if (g) g.rows.push(p);
    else groups.push({ division: p.division, rows: [p] });
  }
  return (
    <div className="flex flex-col gap-8">
      {groups.map((g) => (
        <section key={g.division ?? ""} className="flex flex-col gap-3" aria-label={g.division ?? "大分類なし"}>
          <h3>{g.division ?? "大分類なし"}</h3>
          <Table
            head={
              <tr>
                <Th>PJ ID</Th>
                <Th>プロジェクト</Th>
                <Th>ゴール</Th>
                <Th>責任者</Th>
                <Th>職制</Th>
                <Th num>未完了</Th>
                <Th num>期日切れ</Th>
                <Th num>期日なし</Th>
                <Th>状態</Th>
              </tr>
            }
          >
            {g.rows.map((p) => {
              const c = counts.get(p.pjId) ?? { open: 0, overdue: 0, noDue: 0 };
              const href = `${base}?tab=tasks&pj=${encodeURIComponent(p.pjId)}${c.open === 0 ? `&status=${STATUS_ALL}` : ""}`;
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
                  <Td className="whitespace-nowrap text-xs">{p.shokuseiLabel ?? "—"}</Td>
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
  tasks,
  people,
  today,
  actorId,
  sp,
}: {
  projects: SheetProject[];
  tasks: SheetTask[];
  people: Map<number, Person>;
  today: string;
  actorId: number;
  sp: Record<string, string | string[] | undefined>;
}) {
  const filter = parseTaskFilter({ status: param(sp, "status"), assignee: param(sp, "assignee"), pj: param(sp, "pj") });
  const shown = filterTasks(tasks, filter, actorId);
  const projectOf = new Map(projects.map((p) => [p.pjId, p] as const));

  // 絞り込みの選択肢は写しにある値から作る
  const statuses = [...new Set(tasks.map((t) => t.status).filter((s): s is string => s !== null))];
  const assigneeIds = new Set(tasks.map((t) => t.assigneeMemberId).filter((id): id is number => id !== null));
  const assigneeMembers = [...people.values()].filter((p) => assigneeIds.has(p.id));
  const otherNames = [...new Set(tasks.filter((t) => t.assigneeMemberId === null && t.assigneeName !== null).map((t) => t.assigneeName!))];
  const hasNoPj = tasks.some((t) => t.pjId === null);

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
              ...assigneeMembers.map((m) => ({ value: String(m.id), label: m.name })),
              ...otherNames.map((n) => ({ value: `${ASSIGNEE_NAME_PREFIX}${n}`, label: `${n}（メンバー外）` })),
            ],
          },
          {
            name: "pj",
            label: "PJ",
            placeholder: "すべて",
            options: [
              ...projects.map((p) => ({ value: p.pjId, label: `${p.pjId} ${p.name}` })),
              ...(hasNoPj ? [{ value: PJ_NONE, label: "PJなし" }] : []),
            ],
          },
        ]}
      />
      <p className="text-sm text-muted">
        {shown.length} 件（全 {tasks.length} 件）
      </p>
      {shown.length === 0 ? (
        <EmptyState title="タスクがありません" description="絞り込みを変えると出てくるかもしれません（状態の既定は完了・停止を隠しています）。" />
      ) : (
        <Table
          head={
            <tr>
              <Th>No.</Th>
              <Th>PJ</Th>
              <Th>タスク</Th>
              <Th>完了要件</Th>
              <Th>担当</Th>
              <Th>関わる人</Th>
              <Th>優先度</Th>
              <Th>開始</Th>
              <Th>期日</Th>
              <Th>状態</Th>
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
