/**
 * 外部の人（外部コンサル・派遣・業務委託。docs/spec.md §3「外部」）の画面。どれもサーバで組み立てる読むだけの表で、編集の部品は持たない。
 * データは lib/external-data.ts（見てよい行だけ・お金と時間の列なし）から受け取る。
 * - ExternalHome：ホーム（見てよい職制DB・会社DB のプロジェクトと、自分の担当タスク）
 * - ExternalShokuseiDb：職制DB（関わるプロジェクトとそのタスク）
 * - ExternalProject：プロジェクトの詳細（プロパティ・タスク）
 * - ExternalCompanyDb：会社DB（関わるプロジェクトとタスク）
 */
import "@/app/p/_components/hub.css";
import Link from "next/link";
import { Badge, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { EXTERNAL_LABEL } from "@/lib/master-labels";
import { TASK_STATUS, isTaskClosed } from "@/lib/status";
import type { ExternalCompanyView, ExternalPerson, ExternalProjectView, ExternalSheetTask, ExternalTaskView } from "@/lib/external-data";

const period = (start: string | null, end: string | null) => (start || end ? `${formatDate(start)} 〜 ${formatDate(end)}` : "—");

function Person({ p }: { p: ExternalPerson | null }) {
  if (!p) return <span className="text-muted">—</span>;
  return (
    <span className="inline-flex items-center gap-1">
      {p.name}
      {p.external ? <Badge tone="warning">{EXTERNAL_LABEL}</Badge> : null}
    </span>
  );
}

function TaskStatusBadge({ status }: { status: ExternalTaskView["status"] }) {
  return <Badge tone={TASK_STATUS[status].tone}>{TASK_STATUS[status].label}</Badge>;
}

function ProjectTable({ projects, showShokusei }: { projects: readonly ExternalProjectView[]; showShokusei: boolean }) {
  return (
    <Table
      head={
        <tr>
          <Th>プロジェクト</Th>
          {showShokusei ? <Th>職制</Th> : null}
          <Th>会社</Th>
          <Th>ステータス</Th>
          <Th>主</Th>
          <Th>期間</Th>
          <Th>タスク</Th>
        </tr>
      }
    >
      {projects.map((p) => (
        <tr key={p.id}>
          <Td>
            <Link href={`/p/${p.id}`} className="font-medium underline underline-offset-4">
              {p.name}
            </Link>
          </Td>
          {showShokusei ? <Td>{p.shokuseiName}</Td> : null}
          <Td>{p.companyName ? (p.brandName ? `${p.companyName} / ${p.brandName}` : p.companyName) : "—"}</Td>
          <Td>
            <Badge status={p.status} />
          </Td>
          <Td>
            <Person p={p.owner} />
          </Td>
          <Td className="num text-left">{period(p.startDate, p.endDate)}</Td>
          <Td className="num text-left">{p.tasks.length} 件</Td>
        </tr>
      ))}
    </Table>
  );
}

function TaskTableView({ tasks, today, project }: { tasks: readonly (ExternalTaskView & { projectName?: string; projectId?: number })[]; today: string; project?: boolean }) {
  return (
    <Table
      head={
        <tr>
          <Th>タスク</Th>
          {project ? <Th>プロジェクト</Th> : null}
          <Th>ステータス</Th>
          <Th>担当</Th>
          <Th>開始日</Th>
          <Th>締め切り</Th>
        </tr>
      }
    >
      {tasks.map((t) => (
        <tr key={t.id}>
          <Td className="font-medium">{t.title}</Td>
          {project ? (
            <Td>
              {t.projectId !== undefined ? (
                <Link href={`/p/${t.projectId}`} className="underline underline-offset-4">
                  {t.projectName}
                </Link>
              ) : (
                "—"
              )}
            </Td>
          ) : null}
          <Td>
            <TaskStatusBadge status={t.status} />
          </Td>
          <Td>
            <Person p={t.assignee} />
          </Td>
          <Td className="num text-left">{formatDate(t.startDate)}</Td>
          <Td className={`num text-left ${!isTaskClosed(t.status) && t.dueDate && t.dueDate < today ? "text-error" : ""}`}>{formatDate(t.dueDate)}</Td>
        </tr>
      ))}
    </Table>
  );
}

function SheetTaskTable({ tasks, today }: { tasks: readonly ExternalSheetTask[]; today: string }) {
  return (
    <Table
      head={
        <tr>
          <Th>No.</Th>
          <Th>タスク</Th>
          <Th>PJ</Th>
          <Th>担当</Th>
          <Th>作業に関わる人</Th>
          <Th>開始日</Th>
          <Th>期日</Th>
          <Th>状態</Th>
        </tr>
      }
    >
      {tasks.map((t) => (
        <tr key={`${t.taskNo}-${t.inArchiveTab ? "a" : "t"}`}>
          <Td className="num text-left">{t.taskNo}</Td>
          <Td>
            <div className="font-medium">{t.title}</div>
            {t.doneCriteria ? <div className="text-xs text-muted">完了の条件：{t.doneCriteria}</div> : null}
          </Td>
          <Td>{t.projectName ?? t.pjId ?? "—"}</Td>
          <Td>{t.assignee ?? "—"}</Td>
          <Td className="text-xs">{t.collaborators ?? "—"}</Td>
          <Td className="num text-left">{formatDate(t.startDate)}</Td>
          <Td className={`num text-left ${!t.inArchiveTab && t.dueDate && t.dueDate < today ? "text-error" : ""}`}>{formatDate(t.dueDate)}</Td>
          <Td>{t.status ? <Badge tone={t.inArchiveTab ? "muted" : "default"}>{t.status}</Badge> : "—"}</Td>
        </tr>
      ))}
    </Table>
  );
}

export function ExternalHome({
  name,
  projects,
  companies,
  myTasks,
  today,
}: {
  name: string;
  projects: readonly ExternalProjectView[];
  companies: readonly ExternalCompanyView[];
  /** 自分が担当の職制DB のタスク（プロジェクト名つき）。 */
  myTasks: readonly (ExternalTaskView & { projectName: string; projectId: number })[];
  today: string;
}) {
  const myCompanyTasks = companies.flatMap((c) => c.tasks.filter((t) => t.mine && !t.inArchiveTab).map((t) => ({ ...t, companyName: c.company.name })));
  return (
    <div className="hub-page">
      <PageHeader eyebrow="ホーム" title={name} description="関わっているプロジェクトとタスクです。見るだけで、ここからは書き換えられません。" />
      <section className="flex flex-col gap-3" aria-label="自分の担当タスク">
        <h3>自分の担当タスク</h3>
        {myTasks.length === 0 && myCompanyTasks.length === 0 ? (
          <p className="text-sm text-muted">担当のタスクはありません</p>
        ) : null}
        {myTasks.length > 0 ? <TaskTableView tasks={myTasks} today={today} project /> : null}
        {myCompanyTasks.length > 0 ? (
          <Table
            head={
              <tr>
                <Th>タスク</Th>
                <Th>会社</Th>
                <Th>PJ</Th>
                <Th>期日</Th>
                <Th>状態</Th>
              </tr>
            }
          >
            {myCompanyTasks.map((t) => (
              <tr key={`${t.companyName}-${t.taskNo}`}>
                <Td className="font-medium">{t.title}</Td>
                <Td>{t.companyName}</Td>
                <Td>{t.projectName ?? t.pjId ?? "—"}</Td>
                <Td className={`num text-left ${t.dueDate && t.dueDate < today ? "text-error" : ""}`}>{formatDate(t.dueDate)}</Td>
                <Td>{t.status ?? "—"}</Td>
              </tr>
            ))}
          </Table>
        ) : null}
      </section>
      <section className="flex flex-col gap-3" aria-label="職制のプロジェクト">
        <h3>職制のプロジェクト</h3>
        {projects.length > 0 ? <ProjectTable projects={projects} showShokusei /> : <p className="text-sm text-muted">関わっているプロジェクトはありません</p>}
      </section>
      {companies.length > 0 ? (
        <section className="flex flex-col gap-3" aria-label="会社のプロジェクト">
          <h3>会社のプロジェクト</h3>
          <Table
            head={
              <tr>
                <Th>プロジェクト</Th>
                <Th>会社</Th>
                <Th>責任者</Th>
                <Th>状態</Th>
              </tr>
            }
          >
            {companies.flatMap((c) =>
              c.projects.map((p) => (
                <tr key={`${c.company.id}-${p.pjId}`}>
                  <Td>
                    <Link href={`/company/${c.company.id}`} className="font-medium underline underline-offset-4">
                      {p.name}
                    </Link>
                  </Td>
                  <Td>{c.company.name}</Td>
                  <Td>{p.owner ?? "—"}</Td>
                  <Td>{p.status ?? "—"}</Td>
                </tr>
              )),
            )}
          </Table>
          {companies.every((c) => c.projects.length === 0) ? <p className="text-sm text-muted">関わっている会社のプロジェクトはありません</p> : null}
        </section>
      ) : null}
    </div>
  );
}

export function ExternalShokuseiDb({ name, projects, today }: { name: string; projects: readonly ExternalProjectView[]; today: string }) {
  return (
    <div className="hub-page">
      <PageHeader eyebrow="職制 DB" title={`${name} DB`} description="関わっているプロジェクトとタスクだけを出しています。見るだけです。" />
      {projects.length === 0 ? (
        <EmptyState title="関わっているプロジェクトはありません" />
      ) : (
        <>
          <ProjectTable projects={projects} showShokusei={false} />
          {projects.map((p) => (
            <section key={p.id} className="flex flex-col gap-3" aria-label={`${p.name} のタスク`}>
              <h3>
                <Link href={`/p/${p.id}`} className="underline underline-offset-4">
                  {p.name}
                </Link>
                のタスク
              </h3>
              {p.tasks.length > 0 ? <TaskTableView tasks={p.tasks} today={today} /> : <p className="text-sm text-muted">タスクはありません</p>}
            </section>
          ))}
        </>
      )}
    </div>
  );
}

export function ExternalProject({ p, today }: { p: ExternalProjectView; today: string }) {
  return (
    <div className="hub-page">
      <div className="flex flex-col gap-3">
        <nav className="text-xs text-muted" aria-label="パンくず">
          <Link href={`/db/${p.shokuseiCode}`} className="hover:text-text">
            {p.shokuseiName} DB
          </Link>
          <span> ／ プロジェクト</span>
        </nav>
        <header className="flex items-start gap-3">
          <h2 className="flex-1">{p.name}</h2>
          <Badge status={p.status} />
        </header>
        <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
          <dt>会社</dt>
          <dd>{p.companyName ? (p.brandName ? `${p.companyName} / ${p.brandName}` : p.companyName) : "—"}</dd>
          <dt>主</dt>
          <dd>
            <Person p={p.owner} />
          </dd>
          <dt>メンバー</dt>
          <dd className="flex flex-wrap gap-2">
            {p.members.length === 0 ? "—" : p.members.map((m) => <Person key={m.id} p={m} />)}
          </dd>
          <dt>期間</dt>
          <dd className="num text-left">{period(p.startDate, p.endDate)}</dd>
          <dt>KGI</dt>
          <dd>{p.kgi ?? "—"}</dd>
        </dl>
      </div>
      <section className="flex flex-col gap-3" aria-label="タスク">
        <h3>タスク</h3>
        {p.tasks.length > 0 ? <TaskTableView tasks={p.tasks} today={today} /> : <p className="text-sm text-muted">見られるタスクはありません</p>}
      </section>
    </div>
  );
}

export function ExternalCompanyDb({ view, today }: { view: ExternalCompanyView; today: string }) {
  return (
    <div className="hub-page">
      <PageHeader
        eyebrow="会社 DB"
        title={view.company.name}
        description={`関わっているプロジェクトとタスクだけを出しています。見るだけです。${view.lastOkAt ? `（${formatDateTime(view.lastOkAt)} 時点）` : ""}`}
      />
      <section className="flex flex-col gap-3" aria-label="プロジェクト">
        <h3>プロジェクト</h3>
        {view.projects.length === 0 ? (
          <p className="text-sm text-muted">関わっているプロジェクトはありません</p>
        ) : (
          <Table
            head={
              <tr>
                <Th>PJ</Th>
                <Th>大分類</Th>
                <Th>プロジェクト</Th>
                <Th>ゴール</Th>
                <Th>責任者</Th>
                <Th>状態</Th>
              </tr>
            }
          >
            {view.projects.map((p) => (
              <tr key={p.pjId}>
                <Td className="num text-left">{p.pjId}</Td>
                <Td>{p.division ?? "—"}</Td>
                <Td className="font-medium">{p.name}</Td>
                <Td className="text-xs">{p.goal ?? "—"}</Td>
                <Td>{p.owner ?? "—"}</Td>
                <Td>{p.status ?? "—"}</Td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <section className="flex flex-col gap-3" aria-label="タスク">
        <h3>タスク</h3>
        {view.tasks.length > 0 ? <SheetTaskTable tasks={view.tasks} today={today} /> : <p className="text-sm text-muted">関わっているタスクはありません</p>}
      </section>
    </div>
  );
}
