/**
 * プロジェクトページ（spec §5 /p/[id]、Notion のページ相当）。
 * プロパティ → 本文（BlockNote）→ タスク表（再依頼は親の下）→ お金の流れ → このプロジェクトのガント → 議事録 → 工数・コスト合計。
 * 閲覧は project.view、プロパティは project.editProps、本文・タスクの追加・議事録は project.editContent、
 * タスク 1 行ごとの編集・依頼・検収・再依頼は app/p/_lib/task-perms.ts。
 */
import "../_components/hub.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CaretRight, LockSimple, Notebook } from "@phosphor-icons/react/dist/ssr";
import { ActionForm, Badge, Card, Input, Table, Td, Th } from "@/components/ui";
import { Gantt } from "@/components/gantt/Gantt";
import { assertCan, can } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { todayIso } from "@/lib/dates";
import { formatDateTime, formatHours, formatMan } from "@/lib/format";
import { idParam, loadMasters, loadMeetings, loadProject, loadProjectLogs, loadRateLookup, loadTasks, refOf } from "../_lib/data";
import { actualsByMember, actualsByTask, projectOrderFlow, splitActuals, sumHours, type ActualSplit } from "@/lib/pl";
import { ganttRowsFor } from "../_lib/gantt";
import { taskPerms } from "../_lib/task-perms";
import { createMeetingAction } from "../_lib/actions";
import { ProjectProps, ProjectTitle } from "../_components/ProjectProps";
import { ProjectBody } from "../_components/ProjectBody";
import { TaskTable, type TaskActual } from "../_components/TaskTable";
import { OrderFlow } from "../_components/OrderFlow";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = idParam((await params).id);
  const p = id ? await loadProject(id) : null;
  // 非公開の名前を title に出さないよう、見られる人だけ名前を付ける
  const actor = await requireActorPage();
  const name = p && can(actor, "project.view", refOf(p)) ? p.name : "プロジェクト";
  return { title: `${name} | 職制ハブ`, openGraph: { title: `${name} | 職制ハブ` } };
}

const toActual = (s: ActualSplit | undefined): TaskActual => ({
  approvedHours: s?.approved.hours ?? 0,
  pendingHours: s?.pending.hours ?? 0,
  approvedCost: s?.approved.cost ?? 0,
  pendingCost: s?.pending.cost ?? 0,
  missingRate: (s?.approved.missingRate || s?.pending.missingRate) ?? false,
});

function nowJstLocal(): string {
  const d = new Date(Date.now() + 9 * 3600_000);
  return d.toISOString().slice(0, 16);
}

export default async function ProjectPage({ params }: Props) {
  const actor = await requireActorPage();
  const id = idParam((await params).id);
  if (!id) notFound();
  const p = await loadProject(id);
  if (!p) notFound();
  assertCan(actor, "project.view", refOf(p));

  const ref = refOf(p);
  const canEditProps = can(actor, "project.editProps", ref);
  const canEditContent = can(actor, "project.editContent", ref);
  const today = todayIso();

  const [masters, tasks, logs, { rateOf, currentRates }, meetings] = await Promise.all([
    loadMasters(),
    loadTasks([p.id]),
    loadProjectLogs(p.id),
    loadRateLookup(),
    loadMeetings([p.id]),
  ]);
  const shokuseiOf = masters.shokusei.find((s) => s.id === p.shokuseiId);
  const memberName = (mid: number | null) => masters.members.find((m) => m.id === mid)?.name ?? null;
  const companyName = (cid: number | null) => masters.companies.find((c) => c.id === cid)?.name ?? null;

  const byTask = actualsByTask(logs, rateOf);
  const taskLogs = logs.filter((l) => l.taskId !== null);
  const all = splitActuals(logs, rateOf);
  const byMember = actualsByMember(logs, rateOf);
  const visibleMembers = [...byMember.entries()]
    .map(([memberId, split]) => ({ m: masters.members.find((x) => x.id === memberId), memberId, split }))
    .filter(
      (x) =>
        x.m !== undefined &&
        can(actor, "ledger.view", { memberId: x.memberId, shokuseiIds: x.m.shokuseiIds, leadMemberId: x.m.leadMemberId, role: x.m.role }),
    );
  const hiddenMembers = byMember.size - visibleMembers.length;

  // お金の流れ：依頼の木（何次受けか・依頼元）と、職制ごとの受け・出し・人件費（承認済みログ）
  const laborByShokusei = new Map<number, number>();
  for (const sid of new Set(logs.map((l) => l.shokuseiId))) {
    laborByShokusei.set(sid, splitActuals(logs.filter((l) => l.shokuseiId === sid), rateOf).approved.cost);
  }
  const flow = projectOrderFlow(
    p.shokuseiId,
    tasks.map((t) => ({
      id: t.id,
      parentTaskId: t.parentTaskId,
      receiverShokuseiId: t.receiverShokuseiId,
      orderAmount: t.orderAmount,
      acceptedAt: t.acceptedAt,
      canceled: t.status === "canceled",
    })),
    laborByShokusei,
  );
  const edgeOf = new Map(flow.edges.map((e) => [e.taskId, e]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  const ganttRows = ganttRowsFor(actor, { groups: null, projects: [p], tasks, memberName, companyName, today });

  return (
    <div className="hub-page">
      <div className="flex flex-col gap-3">
        <nav className="flex items-center gap-1 text-xs text-muted" aria-label="パンくず">
          <Link href={`/db/${shokuseiOf?.code ?? ""}`} className="hover:text-text">
            {shokuseiOf?.name ?? "職制"} DB
          </Link>
          <CaretRight size={16} />
          <span>プロジェクト</span>
        </nav>
        <header className="flex items-start gap-3">
          <ProjectTitle id={p.id} name={p.name} canEdit={canEditProps} />
          <div className="flex shrink-0 items-center gap-2 pt-2">
            {p.isPrivate ? (
              <Badge tone="warning">
                <LockSimple size={16} /> 非公開
              </Badge>
            ) : null}
            <Badge status={p.status} />
          </div>
        </header>
        <ProjectProps
          p={{
            id: p.id,
            name: p.name,
            status: p.status,
            companyId: p.companyId,
            shokuseiId: p.shokuseiId,
            memberIds: p.memberIds,
            startDate: p.startDate,
            endDate: p.endDate,
            kgi: p.kgi,
            kgiMeasureAt: p.kgiMeasureAt,
            kgiResult: p.kgiResult,
            url: p.url,
            progressNote: p.progressNote,
            isPrivate: p.isPrivate,
          }}
          canEdit={canEditProps}
          companies={masters.companies}
          shokusei={masters.shokusei.filter((s) => s.id === p.shokuseiId || can(actor, "project.create", { shokuseiId: s.id }))}
          members={masters.members}
        />
      </div>

      <section className="hub-section" aria-label="本文">
        <h3>本文</h3>
        <ProjectBody projectId={p.id} body={p.body} editable={canEditContent} />
      </section>

      <section className="hub-section" aria-label="タスク">
        <h3>タスク</h3>
        <TaskTable
          projectId={p.id}
          tasks={tasks.map((t) => ({
            id: t.id,
            title: t.title,
            assigneeMemberId: t.assigneeMemberId,
            startDate: t.startDate,
            dueDate: t.dueDate,
            status: t.status,
            kpi: t.kpi,
            estimatedHours: t.estimatedHours,
            judgement: t.judgement,
            judgementReason: t.judgementReason,
            receiverShokuseiId: t.receiverShokuseiId,
            orderAmount: t.orderAmount,
            acceptedAt: t.acceptedAt,
            completedAt: t.completedAt,
            updatedAt: t.updatedAt.toISOString(),
            actual: toActual(byTask.get(t.id)),
            parentTaskId: t.parentTaskId,
            requesterShokuseiId: edgeOf.get(t.id)?.requesterShokuseiId ?? p.shokuseiId,
            tier: edgeOf.get(t.id)?.tier ?? null,
            perms: taskPerms(actor, ref, t, t.parentTaskId !== null ? (taskById.get(t.parentTaskId) ?? null) : null),
          }))}
          totals={{
            estimatedHours: sumHours(tasks.map((t) => t.estimatedHours)),
            actual: toActual(splitActuals(taskLogs, rateOf)),
          }}
          members={masters.members.map((m) => ({ id: m.id, name: m.name, shokuseiIds: m.shokuseiIds }))}
          shokusei={masters.shokusei.map((s) => ({ id: s.id, name: s.name }))}
          currentRates={currentRates}
          canAdd={canEditContent}
          today={today}
        />
      </section>

      {flow.edges.length > 0 ? (
        <section className="hub-section" aria-label="お金の流れ">
          <h3>お金の流れ</h3>
          <OrderFlow
            flow={flow}
            tasks={tasks.map((t) => ({ id: t.id, title: t.title, parentTaskId: t.parentTaskId }))}
            shokusei={masters.shokusei.map((s) => ({ id: s.id, name: s.name }))}
            projectShokuseiId={p.shokuseiId}
          />
        </section>
      ) : null}

      <section className="hub-section" aria-label="ガント">
        <h3>ガント</h3>
        <Gantt rows={ganttRows} today={today} initialZoom="week" maxHeight="480px" emptyLabel="タスクを足すとここに出ます" />
      </section>

      <section className="hub-section" aria-label="議事録">
        <div className="hub-section-head">
          <h3>議事録</h3>
        </div>
        {meetings.length > 0 ? (
          <Table head={<tr><Th>日時</Th><Th>タイトル</Th><Th>参加者</Th></tr>}>
            {[...meetings].reverse().map((m) => (
              <tr key={m.id}>
                <Td className="num w-44 text-left">{formatDateTime(m.heldAt)}</Td>
                <Td>
                  <Link href={`/p/${p.id}/m/${m.id}`} className="inline-flex items-center gap-2 underline underline-offset-4">
                    <Notebook size={16} />
                    {m.title}
                  </Link>
                </Td>
                <Td className="text-xs text-muted">
                  {(m.attendeeIds ?? []).map((aid) => memberName(aid)).filter(Boolean).join("、") || "—"}
                </Td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="text-sm text-muted">議事録はまだありません</p>
        )}
        {canEditContent ? (
          <Card tone="default">
            <ActionForm action={createMeetingAction} submitLabel="議事録を作る" className="flex-wrap items-end">
              <input type="hidden" name="projectId" value={p.id} />
              <Input label="タイトル" name="title" required placeholder="定例 #1" className="w-64" />
              <Input label="日時" name="heldAt" type="datetime-local" required defaultValue={nowJstLocal()} className="w-56" />
            </ActionForm>
          </Card>
        ) : null}
      </section>

      <section className="hub-section" aria-label="工数・コスト合計">
        <h3>工数・コスト合計</h3>
        <div className="grid gap-3 md:grid-cols-3">
          <Card tone="accent">
            <div className="eyebrow mb-2">承認済み</div>
            <div className="font-display text-2xl tabular-nums">{formatHours(all.approved.hours)}</div>
            <div className="text-muted tabular-nums">{formatMan(all.approved.cost, 1)}</div>
          </Card>
          <Card>
            <div className="eyebrow mb-2">未承認</div>
            <div className="font-display text-2xl tabular-nums">{formatHours(all.pending.hours)}</div>
            <div className="text-muted tabular-nums">{formatMan(all.pending.cost, 1)}</div>
          </Card>
          <Card>
            <div className="eyebrow mb-2">うちタスクに付いていないログ</div>
            <div className="font-display text-2xl tabular-nums">
              {formatHours(sumHours(logs.filter((l) => l.taskId === null).map((l) => l.hours)))}
            </div>
            <div className="text-xs text-muted">ログで「仕事」だけ選んだ分</div>
          </Card>
        </div>
        {all.approved.missingRate || all.pending.missingRate ? (
          <p className="text-xs text-error">単価が未登録の職制・期のログがあり、その分はコストに入っていません</p>
        ) : null}
        {visibleMembers.length > 0 ? (
          <Table
            head={
              <tr>
                <Th>メンバー</Th>
                <Th num>承認済み時間</Th>
                <Th num>コスト</Th>
                <Th num>未承認時間</Th>
                <Th num>未承認コスト</Th>
              </tr>
            }
          >
            {visibleMembers.map((x) => (
              <tr key={x.memberId}>
                <Td>{x.m?.name}</Td>
                <Td num>{formatHours(x.split.approved.hours)}</Td>
                <Td num>{formatMan(x.split.approved.cost, 1)}</Td>
                <Td num>{formatHours(x.split.pending.hours)}</Td>
                <Td num>{formatMan(x.split.pending.cost, 1)}</Td>
              </tr>
            ))}
          </Table>
        ) : null}
        {hiddenMembers > 0 ? (
          <p className="text-xs text-muted">ほか {hiddenMembers} 人の内訳は、台帳を見る権限が無いため出していません（合計には入っています）</p>
        ) : null}
      </section>
    </div>
  );
}
