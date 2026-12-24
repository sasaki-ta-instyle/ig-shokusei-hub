/**
 * プロジェクトページ（spec §5 /p/[id]、Notion のページ相当）。
 * プロパティ → 時間と予算（予算時間・使った時間・残業・KPI・メンバー別）→ 代行（代行のプロジェクトだけ）→ 本文（BlockNote）→ タスク表（再依頼は親の下）→ お金の流れ → ガント → 議事録。
 * 円は実際の給与の時給で数える。合計の円は cost.viewTotal（管理者・その職制の職制長と上長・主）、人ごとの円は cost.viewByMember（管理者・本人）だけに出す。
 * 閲覧は project.view、プロパティは project.editProps、本文・タスクの追加・議事録は project.editContent、
 * タスク 1 行ごとの編集・依頼・検収・再依頼は app/p/_lib/task-perms.ts。
 * 会社DB から受けた仮想プロジェクト（projects.sheet_pj_id。spec §11「職制DB とつなぐ」）は、会社DB への印とリンク・会社DB のタスクの一覧（読むだけ）を出す。
 * 線が外れたら「会社DB から外れました」。
 */
import { ownerCandidates } from "@/app/p/_lib/owners";
import "../_components/hub.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CaretRight, LockSimple, Notebook } from "@phosphor-icons/react/dist/ssr";
import { ActionForm, Badge, Card, Input, Table, Td, Th } from "@/components/ui";
import { Gantt } from "@/components/gantt/Gantt";
import { assertCan, can } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { loadExternalProject } from "@/lib/external-data";
import { ExternalProject } from "@/app/_components/external/ExternalViews";
import { todayIso } from "@/lib/dates";
import { formatDateTime, formatHours, formatMan, formatPct } from "@/lib/format";
import { idParam, loadMasters, loadMeetings, loadOrderRates, loadProject, loadProjectLogs, loadTasks, memberChoicesFor, refOf } from "../_lib/data";
import { getCurrentPeriod, loadCompanies, loadShokuseiAgency, loadWageLookup } from "@/lib/pl/queries";
import { loadProjectAgency } from "../_lib/agency";
import { AgencySection } from "../_components/AgencySection";
import { actualsByMember, actualsByShokusei, actualsByTask, projectHoursSummary, projectOrderFlow, splitActuals, sumHours, type ActualSplit } from "@/lib/pl";
import { JUDGEMENT_LABEL } from "@/lib/status";
import { ganttRowsFor } from "../_lib/gantt";
import { taskPerms } from "../_lib/task-perms";
import { orderResponseOf } from "@/lib/order-response";
import { DeleteProjectButton } from "../_components/DeleteProjectButton";
import { createMeetingAction } from "../_lib/actions";
import { ProjectProps, ProjectTitle } from "../_components/ProjectProps";
import { ProjectBody } from "../_components/ProjectBody";
import { TaskTable, type TaskActual } from "../_components/TaskTable";
import { OrderFlow } from "../_components/OrderFlow";
import { loadSheetTasksOfProject } from "@/lib/sheets/queries";
import { isClosed, isOverdue, taskStatusTone } from "@/lib/sheets/view";
import { formatDate, formatYen } from "@/lib/format";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = idParam((await params).id);
  const p = id ? await loadProject(id) : null;
  // 非公開の名前を title に出さないよう、見られる人だけ名前を付ける（外部の人は can の EXTERNAL_RULES で決まる）
  const actor = await requireActorPage({ allowExternal: true });
  const name = p && can(actor, "project.view", refOf(p)) ? p.name : "プロジェクト";
  return { title: `${name} | 職制ハブ`, openGraph: { title: `${name} | 職制ハブ` } };
}

/** タスク表の実績。showCost = false（合計の円を見られない人）なら円は null にして渡す（クライアントに送らない）。 */
const toActual = (s: ActualSplit | undefined, showCost: boolean): TaskActual => ({
  approvedHours: s?.approved.hours ?? 0,
  pendingHours: s?.pending.hours ?? 0,
  approvedCost: showCost ? (s?.approved.cost ?? 0) : null,
  pendingCost: showCost ? (s?.pending.cost ?? 0) : null,
  missingWage: showCost && ((s?.approved.missingWage || s?.pending.missingWage) ?? false),
});

const pct = (v: number | null) => (v === null ? "—" : formatPct(Math.round(v * 10) / 10));

function nowJstLocal(): string {
  const d = new Date(Date.now() + 9 * 3600_000);
  return d.toISOString().slice(0, 16);
}

export default async function ProjectPage({ params }: Props) {
  // 外部の人も入れる（関わるプロジェクトだけ。読むだけの ExternalProject を出し、編集の部品・お金・時間・本文は渡さない）
  const actor = await requireActorPage({ allowExternal: true });
  const id = idParam((await params).id);
  if (!id) notFound();
  const p = await loadProject(id);
  if (!p) notFound();
  if (actor.isExternal) {
    // 見られないプロジェクトはあるかどうかも見せない（404）
    const view = await loadExternalProject(actor, p);
    if (!view) notFound();
    return <ExternalProject p={view} today={todayIso()} />;
  }
  assertCan(actor, "project.view", refOf(p));

  const ref = refOf(p);
  const canEditProps = can(actor, "project.editProps", ref);
  const canEditKgi = can(actor, "project.editKgi", { shokuseiId: p.shokuseiId, ownerMemberId: p.ownerMemberId });
  const canEditContent = can(actor, "project.editContent", ref);
  // 削除はアーカイブしたものだけ（ステータスをアーカイブにしてから）
  const canDelete = p.status === "archived" && can(actor, "project.delete", { shokuseiId: p.shokuseiId });
  const today = todayIso();

  const showTotal = can(actor, "cost.viewTotal", { shokuseiId: p.shokuseiId, ownerMemberId: p.ownerMemberId });
  // 代行：率と月の額は agency.manage（管理者・その職制の職制長）の人にだけ読む
  const manageAgency = can(actor, "agency.manage", { shokuseiId: p.shokuseiId });
  const agency = await loadProjectAgency(p.id, manageAgency);
  const agencyPeriod = agency && manageAgency ? await getCurrentPeriod() : null;
  const agencyMonthly =
    agency && manageAgency && agencyPeriod
      ? await (async () => {
          const result = await loadShokuseiAgency(p.shokuseiId, agencyPeriod, await loadCompanies(agencyPeriod.id), today);
          return {
            periodLabel: agencyPeriod.label,
            months: result?.months ?? [],
            contract: result?.contracts.find((c) => c.projectId === p.id) ?? null,
          };
        })()
      : null;
  const [masters, tasks, logs, wageOf, orderRates, meetings] = await Promise.all([
    loadMasters(),
    loadTasks([p.id]),
    loadProjectLogs(p.id),
    loadWageLookup(),
    loadOrderRates(),
    loadMeetings([p.id]),
  ]);
  const shokuseiOf = masters.shokusei.find((s) => s.id === p.shokuseiId);
  const memberName = (mid: number | null) => masters.members.find((m) => m.id === mid)?.name ?? null;
  const companyName = (cid: number | null) => masters.companies.find((c) => c.id === cid)?.name ?? null;

  const byTask = actualsByTask(logs, wageOf);
  const taskLogs = logs.filter((l) => l.taskId !== null);
  const all = splitActuals(logs, wageOf);
  const summary = projectHoursSummary({
    budgetHours: p.budgetHours === null ? null : Number(p.budgetHours),
    logs,
    tasks: tasks.map((t) => ({
      kpi: t.kpi,
      judgement: t.judgement,
      status: t.status,
      estimatedHours: t.estimatedHours === null ? null : Number(t.estimatedHours),
    })),
  });

  // メンバー別：時間は台帳を見られる人と、合計の円を見られる人（主・職制長・上長・管理者）に出す。円は人ごとの円を見られる行だけ
  const byMember = actualsByMember(logs, wageOf);
  const memberRows = [...byMember.entries()]
    .map(([memberId, split]) => ({ m: masters.members.find((x) => x.id === memberId), memberId, split }))
    .filter(
      (x) =>
        x.m !== undefined &&
        (showTotal ||
          can(actor, "ledger.view", { memberId: x.memberId, shokuseiIds: x.m.shokuseiIds, leadMemberId: x.m.leadMemberId, role: x.m.role })),
    )
    .map((x) => ({ ...x, showYen: can(actor, "cost.viewByMember", { memberId: x.memberId }) }))
    .sort((a, b) => (a.memberId === p.ownerMemberId ? -1 : b.memberId === p.ownerMemberId ? 1 : b.split.approved.hours - a.split.approved.hours));
  const hiddenMembers = byMember.size - memberRows.length;
  const anyYenColumn = memberRows.some((x) => x.showYen);

  // お金の流れ：依頼の木（何次受けか・依頼元）と、職制ごとの受け・出し・人件費（承認済みログ）
  const laborByShokusei = new Map<number, number>();
  if (showTotal) for (const [sid, split] of actualsByShokusei(logs, wageOf)) laborByShokusei.set(sid, split.approved.cost);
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

  const sheetTasks = p.sheetPjId !== null && p.companyId !== null ? await loadSheetTasksOfProject(p.companyId, p.sheetPjId) : [];
  const sheetLinked = p.sheetPjId !== null && p.sheetUnlinkedAt === null && p.archivedAt === null;
  const ganttRows = ganttRowsFor(actor, { groups: null, projects: [p], tasks, members: masters.members, companyName, today });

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
          <ProjectTitle id={p.id} name={p.name} icon={p.icon} canEdit={canEditProps && !sheetLinked} />
          <div className="flex shrink-0 items-center gap-2 pt-2">
            {p.isPrivate ? (
              <Badge tone="warning">
                <LockSimple size={16} /> 非公開
              </Badge>
            ) : null}
            <Badge status={p.status} />
            {canDelete ? <DeleteProjectButton id={p.id} name={p.name} backHref={`/db/${shokuseiOf?.code ?? ""}`} /> : null}
          </div>
        </header>
        {p.sheetPjId !== null && p.companyId !== null ? (
          <SheetLinkNote
            companyId={p.companyId}
            companyName={companyName(p.companyId) ?? "会社"}
            pjId={p.sheetPjId}
            linked={sheetLinked}
            unlinkedAt={p.sheetUnlinkedAt}
          />
        ) : null}
        <ProjectProps
          p={{
            id: p.id,
            name: p.name,
            status: p.status,
            companyId: p.companyId,
            brandId: p.brandId,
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
            budgetHours: p.budgetHours === null ? null : Number(p.budgetHours),
            ownerMemberId: p.ownerMemberId,
          }}
          canEdit={canEditProps}
          canEditKgi={canEditKgi}
          companies={masters.companies}
          brands={masters.brands}
          shokusei={masters.shokusei.filter((s) => s.id === p.shokuseiId || can(actor, "project.create", { shokuseiId: s.id }))}
          members={memberChoicesFor(masters.members, p.shokuseiId, p.memberIds)}
          owners={ownerCandidates(masters.members, p.shokuseiId)}
          sheetLocked={sheetLinked}
        />
      </div>

      <section className="hub-section" aria-label="時間と予算">
        <h3>時間と予算</h3>
        <div className="grid gap-3 md:grid-cols-4">
          <Card tone="accent">
            <div className="eyebrow mb-2">使った時間（承認済み）</div>
            <div className="font-display text-2xl tabular-nums">
              {formatHours(summary.usedHours)}
              <span className="text-base text-muted"> / {summary.budgetHours === null ? "予算未設定" : formatHours(summary.budgetHours)}</span>
            </div>
            <div className="text-xs text-muted tabular-nums">
              {summary.consumptionPct === null ? "" : `消化率 ${pct(summary.consumptionPct)}・`}
              {summary.remainingHours === null ? "" : summary.remainingHours < 0 ? `予算を ${formatHours(-summary.remainingHours)} 超過` : `残り ${formatHours(summary.remainingHours)}`}
              {summary.pendingHours > 0 ? `・未承認 ${formatHours(summary.pendingHours)}` : ""}
            </div>
          </Card>
          <Card>
            <div className="eyebrow mb-2">うち残業</div>
            <div className="font-display text-2xl tabular-nums">{formatHours(summary.overtimeHours)}</div>
            <div className="text-xs text-muted tabular-nums">
              残業の比率 {summary.overtimeRatio === null ? "—" : pct(summary.overtimeRatio * 100)}・タスクの見込み合計 {formatHours(summary.estimatedHours)}
            </div>
          </Card>
          <Card>
            <div className="eyebrow mb-2">KPI 達成</div>
            <div className="font-display text-2xl tabular-nums">
              {summary.kpi.achievementRate === null ? "—" : pct(summary.kpi.achievementRate * 100)}
            </div>
            <div className="text-xs text-muted tabular-nums">
              {JUDGEMENT_LABEL.above} {summary.kpi.above}・{JUDGEMENT_LABEL.meet} {summary.kpi.meet}・{JUDGEMENT_LABEL.below} {summary.kpi.below}・未判定 {summary.kpi.unjudged}
            </div>
            <div className="mt-1 text-xs text-muted">KGI：{p.kgi ?? "未設定"}{p.kgiResult ? ` → ${p.kgiResult}` : ""}</div>
          </Card>
          <Card>
            <div className="eyebrow mb-2">コスト（承認済み）</div>
            {showTotal ? (
              <>
                <div className="font-display text-2xl tabular-nums">{formatMan(all.approved.cost, 1)}</div>
                <div className="text-xs text-muted tabular-nums">未承認 {formatMan(all.pending.cost, 1)}・実際の給与の時給で数える</div>
              </>
            ) : (
              <div className="text-sm text-muted">円は主・職制長・上長が見られます</div>
            )}
          </Card>
        </div>
        {showTotal && (all.approved.missingWage || all.pending.missingWage) ? (
          <p className="text-xs text-error">時給なし（報酬が未登録など）の人のログがあり、その分は円に入っていません（時間には入っています）</p>
        ) : null}
        {memberRows.length > 0 ? (
          <Table
            head={
              <tr>
                <Th>メンバー</Th>
                <Th num>使った時間（承認済み）</Th>
                <Th num>うち残業</Th>
                <Th num>未承認</Th>
                {anyYenColumn ? <Th num>コスト</Th> : null}
              </tr>
            }
          >
            {memberRows.map((x) => (
              <tr key={x.memberId}>
                <Td>
                  {x.m?.name}
                  {x.memberId === p.ownerMemberId ? <span className="ml-2"><Badge tone="info">主</Badge></span> : null}
                </Td>
                <Td num>{formatHours(x.split.approved.hours)}</Td>
                <Td num>{x.split.approved.overtimeHours > 0 ? formatHours(x.split.approved.overtimeHours) : "—"}</Td>
                <Td num className={x.split.pending.hours > 0 ? "text-warning" : "text-muted"}>{x.split.pending.hours > 0 ? formatHours(x.split.pending.hours) : "—"}</Td>
                {anyYenColumn ? (
                  <Td num>
                    {!x.showYen ? (
                      <span className="text-muted">—</span>
                    ) : x.split.approved.missingWage || x.split.pending.missingWage ? (
                      <span className="text-error">時給なし</span>
                    ) : (
                      <>
                        {formatMan(x.split.approved.cost, 1)}
                        {x.split.pending.cost > 0 ? <div className="text-xs text-muted">未承認 {formatMan(x.split.pending.cost, 1)}</div> : null}
                      </>
                    )}
                  </Td>
                ) : null}
              </tr>
            ))}
          </Table>
        ) : null}
        <p className="text-xs text-muted">
          {hiddenMembers > 0 ? `ほか ${hiddenMembers} 人の内訳は出していません（合計には入っています）。` : ""}
          タスクに付いていないログ（ログで「仕事」だけ選んだ分）{formatHours(sumHours(logs.filter((l) => l.taskId === null).map((l) => l.hours)))} も使った時間に入ります。
        </p>
      </section>

      {agency ? (
        <AgencySection
          projectId={p.id}
          agency={agency}
          companyName={companyName(p.companyId)}
          startDate={p.startDate}
          endDate={p.endDate}
          manage={manageAgency}
          members={manageAgency ? masters.members.filter((m) => m.shokuseiIds.includes(p.shokuseiId)).map((m) => ({ id: m.id, name: m.name })) : []}
          memberName={memberName}
          monthly={agencyMonthly}
          today={today}
        />
      ) : null}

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
            icon: t.icon,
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
            actual: toActual(byTask.get(t.id), showTotal),
            parentTaskId: t.parentTaskId,
            requesterShokuseiId: edgeOf.get(t.id)?.requesterShokuseiId ?? p.shokuseiId,
            tier: edgeOf.get(t.id)?.tier ?? null,
            perms: taskPerms(actor, ref, t, t.parentTaskId !== null ? (taskById.get(t.parentTaskId) ?? null) : null),
            response: orderResponseOf(t),
            returnNote: t.returnNote,
            canRespond: t.receiverShokuseiId !== null && can(actor, "task.respondOrder", { receiverShokuseiId: t.receiverShokuseiId }),
            sheetOrder: t.sheetTaskNo !== null && t.sheetChangedAt === null,
          }))}
          totals={{
            estimatedHours: sumHours(tasks.map((t) => t.estimatedHours)),
            actual: toActual(splitActuals(taskLogs, wageOf), showTotal),
          }}
          members={memberChoicesFor(masters.members, p.shokuseiId, tasks.map((t) => t.assigneeMemberId).filter((x): x is number => x !== null))}
          shokusei={masters.shokusei.map((s) => ({ id: s.id, name: s.name }))}
          orderRates={orderRates}
          canAdd={canEditContent}
          today={today}
        />
      </section>

      {p.sheetPjId !== null && sheetLinked ? (
        <section className="hub-section" aria-label="会社DB のタスク">
          <h3>会社DB のタスク</h3>
          <p className="text-xs text-muted">
            会社DB（スプレッドシート）のこのプロジェクトのタスクです。読むだけで、直すのはスプレッドシート。ほかの職制の人が担当のタスクは、上のタスクにオーダー（金額未定）として入ります。
          </p>
          {sheetTasks.length === 0 ? (
            <p className="text-sm text-muted">会社DB にタスクはありません</p>
          ) : (
            <Table
              head={
                <tr>
                  <Th>No.</Th>
                  <Th>タスク</Th>
                  <Th>担当</Th>
                  <Th>期日</Th>
                  <Th>状態</Th>
                  <Th>オーダー</Th>
                </tr>
              }
            >
              {sheetTasks.map((t) => {
                const order = t.taskNo ? tasks.find((x) => x.sheetTaskNo === t.taskNo && x.sheetChangedAt === null) : undefined;
                return (
                  <tr key={t.id}>
                    <Td className="whitespace-nowrap tabular-nums">{t.taskNo || "—"}</Td>
                    <Td className="min-w-56">{t.title || "—"}</Td>
                    <Td className="whitespace-nowrap">{(t.assigneeMemberId !== null ? memberName(t.assigneeMemberId) : null) ?? t.assigneeName ?? "—"}</Td>
                    <Td className={`num text-left ${isOverdue(t, today) ? "font-semibold text-error" : ""}`}>{formatDate(t.dueDate, { withYear: true })}</Td>
                    <Td className="whitespace-nowrap">
                      {t.status ? <Badge tone={taskStatusTone(t.status)}>{t.status}</Badge> : <span className="text-muted">—</span>}
                      {isClosed(t) && t.inArchiveTab ? <div className="text-xs text-muted">完了・停止のタブ</div> : null}
                    </Td>
                    <Td className="whitespace-nowrap text-xs">
                      {order ? (
                        <>
                          {masters.shokusei.find((x) => x.id === order.receiverShokuseiId)?.name ?? "—"}へ・
                          {order.orderAmount === null ? <span className="text-warning">金額未定</span> : formatYen(order.orderAmount)}
                          {order.status === "canceled" ? "・中止" : ""}
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
        </section>
      ) : null}

      {flow.edges.length > 0 ? (
        <section className="hub-section" aria-label="お金の流れ">
          <h3>お金の流れ</h3>
          <OrderFlow
            flow={flow}
            tasks={tasks.map((t) => ({ id: t.id, title: t.title, parentTaskId: t.parentTaskId }))}
            shokusei={masters.shokusei.map((s) => ({ id: s.id, name: s.name }))}
            projectShokuseiId={p.shokuseiId}
            showLabor={showTotal}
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
            <ActionForm action={createMeetingAction} submitLabel="議事録を作る" className="flex-wrap">
              <input type="hidden" name="projectId" value={p.id} />
              <Input label="タイトル" name="title" required placeholder="定例 #1" />
              <Input label="日時" name="heldAt" type="datetime-local" required defaultValue={nowJstLocal()} />
            </ActionForm>
          </Card>
        ) : null}
      </section>

    </div>
  );
}

/** 会社DB の印：つながっている間は会社DB へのリンク、外れたら「会社DB から外れました」。 */
function SheetLinkNote({
  companyId,
  companyName,
  pjId,
  linked,
  unlinkedAt,
}: {
  companyId: number;
  companyName: string;
  pjId: string;
  linked: boolean;
  unlinkedAt: string | null;
}) {
  const href = `/company/${companyId}?tab=tasks&pj=${encodeURIComponent(pjId)}`;
  if (linked) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="info">会社DB</Badge>
        <Link href={href} className="underline underline-offset-4">
          {companyName} {pjId}
        </Link>
        <span className="text-xs text-muted">名前・期間は会社DB に合わせます。主・予算時間・KGI はここで決めます</span>
      </p>
    );
  }
  return (
    <p className="notice">
      会社DB から外れました{unlinkedAt ? `（${formatDate(unlinkedAt, { withYear: true })}）` : ""}。元は{" "}
      <Link href={href} className="underline underline-offset-4">
        {companyName} {pjId}
      </Link>
      。ログとお金はこのプロジェクトに残ります。
    </p>
  );
}
