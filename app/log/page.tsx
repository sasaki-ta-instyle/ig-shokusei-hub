/**
 * やったことログ（spec §5 `/log`・design.md §6）。
 * 週（月曜）を選び、行で入力する。週合計と稼働可能時間（lib/capacity）、その月の残業と固定残業（勤務ルール）を並べる。
 * 行ごとに「うち残業」を入れる（その行の時間以下・0.5 刻み。人件費では割増で数える）。
 * 自分の未承認の行だけ編集・削除できる。承認者（log.approve）には承認待ち一覧と一括承認を出す。
 */
import { owningShokuseiId } from "@/lib/log/work-shokusei";
import type { Metadata } from "next";
import Link from "next/link";
import { asc, inArray, isNull } from "drizzle-orm";
import { CaretLeft, CaretRight, NotePencil } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { weekCapacity } from "@/lib/capacity";
import { addDays, isIsoDate, mondayOf, todayIso, DATE_INPUT_MAX } from "@/lib/dates";
import { formatDate, formatHours } from "@/lib/format";
import { monthLabel, monthOf, sumHours, type MonthlyOvertime } from "@/lib/pl";
import { loadMyMonthOvertime } from "@/app/_lib/home-queries";
import { isTaskClosed } from "@/lib/status";
import { can } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { parseDeliverable } from "./_lib/deliverable";
import { getMyWeekLogs, getPendingForApprover, getSheetTaskOptions, getVisibleProjects, loadNames } from "./_lib/queries";
import { loadWorkRules } from "@/lib/pl/queries";
import { ApproveList, type PendingRow } from "./ApproveList";
import { LogEditor, type CopySource, type LogRowData, type Suggestion } from "./LogEditor";

export const metadata: Metadata = { title: "やったことログ | 職制ハブ" };

/** ?week= を月曜に。日付でなければ今週。 */
function weekOf(param: string | string[] | undefined): string {
  if (typeof param === "string" && isIsoDate(param)) return mondayOf(param);
  return mondayOf(todayIso());
}

const weekLabel = (w: string) => `${formatDate(w, { withYear: true })} – ${formatDate(addDays(w, 6))}`;

export default async function LogPage({ searchParams }: { searchParams: Promise<{ week?: string | string[] }> }) {
  const actor = await requireActorPage();
  const sp = await searchParams;
  const week = weekOf(sp.week);
  const sunday = addDays(week, 6);
  const thisWeek = mondayOf(todayIso());

  const lastWeek = addDays(week, -7);
  const [shokuseiRows, companies, projects, myLogs, pending, overtime, lastWeekLogs, workRules] = await Promise.all([
    db.select({ id: schema.shokusei.id, name: schema.shokusei.name, sortOrder: schema.shokusei.sortOrder }).from(schema.shokusei),
    db
      .select({ id: schema.companies.id, name: schema.companies.name })
      .from(schema.companies)
      .where(isNull(schema.companies.archivedAt))
      .orderBy(asc(schema.companies.sortOrder)),
    getVisibleProjects(actor),
    getMyWeekLogs(actor.id, week),
    getPendingForApprover(actor),
    loadMyMonthOvertime(actor.id, monthOf(week)), // 週は月曜の月に数える（台帳・PL と同じ）
    getMyWeekLogs(actor.id, lastWeek), // 「先週の行からコピー」（定例など毎週ある行）
    loadWorkRules(),
  ]);
  const projectIds = projects.map((p) => p.id);
  const taskRows = projectIds.length
    ? await db
        .select({
          id: schema.tasks.id,
          title: schema.tasks.title,
          projectId: schema.tasks.projectId,
          assigneeMemberId: schema.tasks.assigneeMemberId,
          startDate: schema.tasks.startDate,
          completedAt: schema.tasks.completedAt,
          status: schema.tasks.status,
          receiverShokuseiId: schema.tasks.receiverShokuseiId,
        })
        .from(schema.tasks)
        .where(inArray(schema.tasks.projectId, projectIds))
        .orderBy(asc(schema.tasks.projectId), asc(schema.tasks.sortOrder), asc(schema.tasks.id))
    : [];
  const visibleTasks = taskRows;
  const sheetTaskOptions = await getSheetTaskOptions(projects);

  // 自分の職制（primary を先頭に）
  const myShokusei = shokuseiRows
    .filter((s) => actor.shokuseiIds.has(s.id))
    .sort((a, b) => (a.id === actor.primaryShokuseiId ? -1 : b.id === actor.primaryShokuseiId ? 1 : a.sortOrder - b.sortOrder));

  // 今週の担当タスク：未完了で、開始が今週の日曜までのもの（遅れているものも含む）
  const suggestions: Suggestion[] = visibleTasks
    .filter(
      (t) =>
        t.assigneeMemberId === actor.id &&
        t.completedAt === null &&
        !isTaskClosed(t.status) &&
        (t.startDate === null || t.startDate <= sunday),
    )
    .map((t) => {
      const p = projects.find((x) => x.id === t.projectId)!;
      // 時間はそのタスクを持つ職制に付ける（依頼なら受け手、そうでなければプロジェクトの職制）。兼務の人が主な職制に付けてしまわないように
      const owning = owningShokuseiId(p.shokuseiId, t.receiverShokuseiId);
      const shokuseiId = actor.shokuseiIds.has(owning) ? owning : null;
      return { taskId: t.id, projectId: t.projectId, companyId: p.companyId, title: t.title, shokuseiId };
    });

  const toRowData = (l: (typeof myLogs)[number]): LogRowData => {
    const d = parseDeliverable(l);
    return {
      id: l.id,
      shokuseiId: l.shokuseiId,
      companyId: l.companyId,
      projectId: l.projectId,
      taskId: l.taskId,
      sheetTaskNo: l.sheetTaskNo ?? "",
      hours: String(l.hours),
      overtimeHours: l.overtimeHours > 0 ? String(l.overtimeHours) : "",
      description: l.description,
      deliverableUrl: d.kind === "url" ? d.url : "",
      noDeliverable: d.kind === "reason",
      deliverableReason: d.kind === "reason" ? d.reason : "",
      resultNote: l.resultNote ?? "",
    };
  };
  const rows: LogRowData[] = myLogs.map(toRowData);
  // 職制長は承認なし（書いた時点で本人の承認済み）。自分で承認した行は直せる
  const selfApprove = can(actor, "log.selfApprove", { memberId: actor.id });
  const isLocked = (l: (typeof myLogs)[number]) => l.approvedAt !== null && !(selfApprove && l.approvedBy === actor.id);
  const editable = rows.filter((r) => !isLocked(myLogs.find((l) => l.id === r.id)!));
  const approvedLogs = myLogs.filter(isLocked);

  const total = sumHours(myLogs.map((l) => l.hours));
  const totalApproved = sumHours(approvedLogs.map((l) => l.hours));
  const cap = weekCapacity(week, workRules); // 所定労働時間（勤務ルール）で数える
  const names = await loadNames({
    projectIds: [...new Set([...myLogs, ...pending, ...lastWeekLogs].map((l) => l.projectId).filter((v): v is number => v !== null))],
    taskIds: [...new Set([...myLogs, ...pending, ...lastWeekLogs].map((l) => l.taskId).filter((v): v is number => v !== null))],
  });
  const whereOf = (l: { companyId: number | null; projectId: number | null; taskId: number | null }) =>
    [
      l.companyId !== null ? names.company.get(l.companyId) : "会社なし",
      l.projectId !== null ? names.project.get(l.projectId) : "仕事なし",
      l.taskId !== null ? names.task.get(l.taskId) : null,
    ]
      .filter(Boolean)
      .join(" / ");

  // 先週の行（承認済みも含む）。コピーすると今週の下書きになる（時間・やったこと・成果物はそのまま、残業と結果の数字は空にする）
  const lastWeekRows: CopySource[] = lastWeekLogs.map((l) => ({
    id: l.id,
    label: `${whereOf(l)} ・ ${l.description}`,
    hours: formatHours(l.hours),
    data: toRowData(l),
  }));

  const pendingRows: PendingRow[] = pending.map((l) => ({
    id: l.id,
    weekLabel: formatDate(l.weekStart),
    memberName: l.memberName,
    shokuseiName: names.shokusei.get(l.shokuseiId) ?? "—",
    where: whereOf(l),
    hoursLabel: formatHours(l.hours),
    description: l.description,
    deliverable: parseDeliverable(l),
    resultNote: l.resultNote,
  }));

  const canWrite = myShokusei.length > 0;

  return (
    <>
      <PageHeader
        eyebrow="LOG"
        title="やったことログ"
        description={
          selfApprove
            ? "週に 1 回、その週にやったことと時間を書きます。職制長のログは承認なしで、保存した時点で台帳と職制 PL の実績に入ります。"
            : "週に 1 回、その週にやったことと時間を書きます。上長が承認した行だけが台帳と職制 PL の実績に入ります。"
        }
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Link href={`/log?week=${addDays(week, -7)}`} className="btn btn-secondary btn-sm" aria-label="前の週">
            <CaretLeft size={16} />
          </Link>
          <div className="min-w-48 text-center font-display text-lg font-semibold tabular-nums">{weekLabel(week)}</div>
          <Link href={`/log?week=${addDays(week, 7)}`} className="btn btn-secondary btn-sm" aria-label="次の週">
            <CaretRight size={16} />
          </Link>
          {week !== thisWeek ? (
            <Link href="/log" className="btn btn-ghost btn-sm">
              今週へ
            </Link>
          ) : (
            <Badge tone="info">今週</Badge>
          )}
          <form action="/log" method="get" className="ml-2 flex items-center gap-2">
            <input type="date" max={DATE_INPUT_MAX} name="week" defaultValue={week} className="input" aria-label="週を日付で選ぶ" />
            <button type="submit" className="btn btn-ghost btn-sm">
              移動
            </button>
          </form>
        </div>
        <div className="flex flex-wrap gap-3">
          <WeekTotal total={total} approved={totalApproved} capacity={cap.hours} holidays={cap.holidays} ruleMissing={cap.ruleMissing} />
          <MonthOvertime ot={overtime} weekOvertime={sumHours(myLogs.map((l) => l.overtimeHours))} />
        </div>
      </div>

      <section className="mb-12 flex flex-col gap-3">
        {approvedLogs.length > 0 ? (
          <Card tone="accent" title="承認済みの行（編集できません）" className="!p-4">
            <ul className="flex flex-col gap-1 text-sm">
              {approvedLogs.map((l) => {
                const d = parseDeliverable(l);
                return (
                  <li key={l.id} className="grid grid-cols-[72px_minmax(0,1fr)_minmax(0,1.4fr)_auto] items-baseline gap-3">
                    <span className="num text-right font-medium">
                      {formatHours(l.hours)}
                      {l.overtimeHours > 0 ? <span className="block text-xs font-normal text-muted">残業 {formatHours(l.overtimeHours)}</span> : null}
                    </span>
                    <span className="truncate text-muted">{whereOf(l)}</span>
                    <span className="truncate">{l.description}</span>
                    <span className="text-xs text-muted">
                      {d.kind === "url" ? (
                        <a href={d.url} target="_blank" rel="noopener noreferrer">成果物</a>
                      ) : d.kind === "reason" ? (
                        `なし：${d.reason}`
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        ) : null}

        {canWrite ? (
          <LogEditor
            key={week} // 保存しても作りかけの行が消えないよう、週が変わったときだけ作り直す
            weekStart={week}
            rows={editable}
            options={{
              shokusei: myShokusei.map((s) => ({ id: s.id, name: s.name })),
              companies,
              projects: projects.map((p) => ({ id: p.id, name: p.name, companyId: p.companyId, shokuseiId: p.shokuseiId })),
              tasks: visibleTasks.map((t) => ({ id: t.id, name: t.title, projectId: t.projectId, receiverShokuseiId: t.receiverShokuseiId })),
              sheetTasks: sheetTaskOptions,
            }}
            defaultShokuseiId={myShokusei[0].id}
            suggestions={suggestions}
            lastWeek={lastWeekRows}
          />
        ) : (
          <EmptyState
            icon={<NotePencil size={32} />}
            title="職制が設定されていないため、ログを書けません"
            description="ログは「どの職制として働いた時間か」で人件費に入ります。管理画面のメンバーで職制を設定してください。"
          />
        )}
      </section>

      {pending.length > 0 ? (
        <section>
          <div className="mb-4 flex items-baseline gap-3">
            <h3>承認待ち</h3>
            <span className="text-sm text-muted">あなたが承認できる、まだ承認していない行（全部の週）</span>
          </div>
          <ApproveList
            key={pending.map((p) => p.id).join(",")}
            rows={pendingRows}
            totalLabel={formatHours(sumHours(pending.map((p) => p.hours)))}
          />
        </section>
      ) : null}
    </>
  );
}

/** その月の残業（承認済み・未承認とも）と固定残業までの残り。超えたら警告。 */
function MonthOvertime({ ot, weekOvertime }: { ot: MonthlyOvertime; weekOvertime: number }) {
  return (
    <div className="min-w-64 rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-xs text-muted">{monthLabel(ot.month)}の残業 / 固定残業</span>
        <span className="num">
          <span className={`font-display text-xl font-semibold ${ot.exceeded ? "text-error" : ""}`}>{formatHours(ot.overtimeHours)}</span>
          <span className="text-muted"> / {ot.fixedHours === null ? "—" : formatHours(ot.fixedHours)}</span>
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted">
        <span>この週 {formatHours(weekOvertime)}</span>
        {ot.remainingHours === null ? (
          <span className="text-warning">勤務ルールが未登録です</span>
        ) : ot.exceeded ? (
          <span className="text-error">固定残業を {formatHours(-ot.remainingHours)} 超えています。上長に相談してください</span>
        ) : (
          <span>残り {formatHours(ot.remainingHours)}</span>
        )}
      </div>
    </div>
  );
}

/** 週合計と稼働可能時間の比較。 */
function WeekTotal({
  total,
  approved,
  capacity,
  holidays,
  ruleMissing,
}: {
  total: number;
  approved: number;
  capacity: number;
  holidays: { date: string; name: string }[];
  ruleMissing: boolean;
}) {
  const ratio = capacity > 0 ? Math.min(1, total / capacity) : 0;
  const over = total > capacity;
  return (
    <div className="min-w-80 rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-xs text-muted">週合計 / 所定時間</span>
        <span className="num">
          <span className="font-display text-xl font-semibold">{formatHours(total)}</span>
          <span className="text-muted"> / {formatHours(capacity)}</span>
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-[var(--r-pill)] bg-surface-3" aria-hidden>
        <div className="h-full rounded-[var(--r-pill)] bg-text" style={{ width: `${ratio * 100}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted">
        <span>うち承認済み {formatHours(approved)}</span>
        {holidays.length > 0 ? <span>休み {holidays.map((h) => `${formatDate(h.date)} ${h.name}`).join("・")}</span> : null}
        {over ? <span className="text-warning">所定時間を {formatHours(total - capacity)} 超えています（残業の目安）</span> : null}
        {ruleMissing ? <span>勤務ルールが無い日は 8h で数えています</span> : null}
      </div>
    </div>
  );
}
