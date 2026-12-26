/**
 * ホームのダッシュボード（spec §5 `/` と `/<handle>`）。持ち分がひと目で分かるように並べる。
 * subjectId = 誰の分か。本人（viewer.id）なら全部、他の人なら呼び出し側が ledger.view を確かめたうえで
 * その人のタスク・ログ・月別だけを出す（承認待ち・受けたオーダー・職制の財布は「見ている人の役割」の話なので本人のときだけ）。
 * - 上のタイル：今週のログ、今月（承認済みの時間・コスト、今月締め切りのタスクの完了数）、今月の残業と固定残業までの残り、今期の時間とコスト、承認待ちログ（承認できる人）または参加プロジェクト
 * - 職制のプロジェクト（主かメンバー）：自分の時間・残業・コストと、プロジェクトの消化率・KPI 達成
 * - 会社のプロジェクト（会社DB・spec §11。company.view）：責任者か、終わっていないタスクの担当・関わる人になっている会社DB のプロジェクト。
 *   役割・自分の担当で終わっていない数・期日切れ・いちばん近い期日。押すと会社DB のタスク（その PJ・担当＝その人）を開く。
 *   無ければ見出しごと出さない。会社DB のタスクは「自分のタスク」には混ぜない（会社DB で見る）
 * 円（コスト）は cost.viewByMember（本人と管理者）のときだけ出す。上長・職制長が部下のページを見ても時間だけ。
 * - 自分の担当タスク（終わっていないもの）を締め切りで分けて並べる：遅れ／今日／今週／来週／それ以降／締め切りなし
 * - 受けたオーダー：他の職制から自職制に頼まれ、まだ検収されていないタスク。担当が自分のものは自分のタスクの中に「◯◯からのオーダー・金額」と添え、
 *   ここには担当が決まっていないものだけを出す（同じタスクを 2 か所に並べない）
 * - 月ベース：今期の月ごとの承認済み時間・未承認・コストと、前年同月の時間（職制 PL の雛形と同じ並び）
 * - 参加プロジェクトのステータス。職制 PL を見られる人（pl.view）には担当職制ごとの財布と今月の利益（実績・目標）
 * 数字の出どころは lib/pl（実績は承認済みのログだけ）。見せてよいかは lib/authz（can）。
 */
import Link from "next/link";
import { asc, eq, isNull } from "drizzle-orm";
import { CheckCircle, NotePencil, Warning } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { Badge, ButtonLink, Card, EmptyState, ItemIcon, Table, Td, Th } from "@/components/ui";
import { WalletBar } from "@/components/stage3/WalletBar";
import { TASK_STATUS } from "@/lib/status";
import { orderResponseLabel, orderResponseOf, orderResponseTone } from "@/lib/order-response";
import { can } from "@/lib/authz";
import { weekCapacity } from "@/lib/capacity";
import { addDays, mondayOf, todayIso } from "@/lib/dates";
import { Group } from "@/components/motion/Group";
import { formatDate, formatHours, formatManAuto, formatPct, formatYen } from "@/lib/format";
import { monthLabel, monthOf, periodMonths, shiftMonth, sumHours, type PersonalMonthly, type Wallet } from "@/lib/pl";
import { getCurrentPeriod, getMemberLedger, getShokuseiMonthly, getShokuseiPl, loadWorkRules, type MonthlyRow } from "@/lib/pl/queries";
import type { Actor } from "@/lib/authz";
import { loadMemberCompanyProjects } from "@/lib/sheets/queries";
import { COMPANY_PROJECT_ROLE_LABEL, memberCompanyProjectHref, type MemberCompanyProject } from "@/lib/sheets/member-projects";
import { taskStatusTone } from "@/lib/sheets/view";
import { PROJECT_STATUS, PROJECT_STATUSES } from "@/lib/status";
import { getMyWeekLogs, getPendingForApprover, getVisibleProjects } from "@/app/log/_lib/queries";
import { DEADLINE_GROUP_LABEL, groupByDeadline, type DeadlineGroup } from "@/app/_lib/deadline-groups";
import {
  loadCompanyNames,
  loadMyMonthly,
  loadMyMonthOvertime,
  loadMyOpenTasks,
  loadMyProjectStats,
  loadMyReceivedOrders,
  loadMyTasksDueIn,
  type MyProjectStat,
  type MyReceivedOrder,
} from "@/app/_lib/home-queries";

const man = formatManAuto;
/** これより多いと畳むグループと、畳む前に見せる行数。 */
const COLLAPSIBLE: ReadonlySet<DeadlineGroup> = new Set(["later", "none"]);
const COLLAPSE_AFTER = 5;

export async function HomeDashboard({ viewer: actor, subjectId }: { viewer: Actor; subjectId: number }) {
  const self = subjectId === actor.id;
  // 人ごとの円は本人と管理者だけ（上長・職制長が部下のページを見ても時間だけ）
  const showYen = can(actor, "cost.viewByMember", { memberId: subjectId });
  const today = todayIso();
  const week = mondayOf(today);
  const sunday = addDays(week, 6);
  const thisMonth = monthOf(today);
  const period = await getCurrentPeriod();

  const [projects, weekLogs, pending, myTasks, shokuseiRows, participation, orders, dueThisMonth, companyNames, monthly, overtime, workRules] = await Promise.all([
    getVisibleProjects(actor),
    getMyWeekLogs(subjectId, week),
    self ? getPendingForApprover(actor) : Promise.resolve([]),
    loadMyOpenTasks(subjectId),
    db
      .select({ id: schema.shokusei.id, name: schema.shokusei.name })
      .from(schema.shokusei)
      .where(isNull(schema.shokusei.archivedAt))
      .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    db.select({ projectId: schema.projectMembers.projectId }).from(schema.projectMembers).where(eq(schema.projectMembers.memberId, subjectId)),
    self ? loadMyReceivedOrders(actor) : Promise.resolve([]),
    loadMyTasksDueIn(subjectId, thisMonth),
    loadCompanyNames(),
    period ? loadMyMonthly(subjectId, period) : Promise.resolve(null),
    loadMyMonthOvertime(subjectId, thisMonth),
    loadWorkRules(),
  ]);
  const myProjects = await loadMyProjectStats(subjectId, new Set(projects.map((p) => p.id)));
  // 会社DB は見られる人（company.view）だけ読む
  const companyProjects = can(actor, "company.view", null) ? await loadMemberCompanyProjects(actor, subjectId, today) : [];
  // プロジェクトの頭に出す職制名（終わった職制のプロジェクトも名前を出す）
  const allShokuseiName = new Map(
    (await db.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei)).map((s) => [s.id, s.name]),
  );
  const projectShokusei = (shokuseiId: number) => allShokuseiName.get(shokuseiId) ?? "—";

  // 担当タスク：見ている人が見られるプロジェクトのものだけ、締め切りで分ける
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const tasks = myTasks.filter((t) => projectById.has(t.projectId));
  const groups = groupByDeadline(tasks, today);
  const overdueCount = groups.find((g) => g.group === "overdue")?.items.length ?? 0;

  // 今月締め切りのタスク（中止は数えない）
  const monthTasks = dueThisMonth.filter((t) => projectById.has(t.projectId) && t.status !== "canceled");
  const monthDone = monthTasks.filter((t) => t.status === "done").length;
  const monthRow = monthly?.rows.find((r) => r.month === thisMonth) ?? null;

  // 参加プロジェクトのステータス件数
  const joinedIds = new Set(participation.map((p) => p.projectId));
  const joined = projects.filter((p) => joinedIds.has(p.id));
  const statusCounts = PROJECT_STATUSES.map((s) => ({ status: s, n: joined.filter((p) => p.status === s).length })).filter((c) => c.n > 0);

  // 今週のログ
  const cap = weekCapacity(week, workRules); // 所定労働時間（勤務ルール）で数える
  const weekTotal = sumHours(weekLogs.map((l) => l.hours));
  const weekUnapproved = sumHours(weekLogs.filter((l) => l.approvedAt === null).map((l) => l.hours));

  // 今期の時間とコスト（台帳と同じ計算）
  const my = period ? (await getMemberLedger(subjectId, period.id)).ledger.total : null;

  // 職制ごとの財布（見ている人の財布なので本人のページだけ）。使った・約束済み・残り・利益は人件費を含むので、
  // cost.viewTotal（admin・自職制の chief/lead）の職制だけ並べる。メンバーは /pl で予算と時間を見る（app/pl/_lib/visibility.ts）
  const walletTargets = self
    ? shokuseiRows.filter((s) => can(actor, "pl.view", { shokuseiId: s.id }) && can(actor, "cost.viewTotal", { shokuseiId: s.id, ownerMemberId: null }))
    : [];
  const wallets: { id: number; name: string; wallet: Wallet; unapprovedHours: number; thisMonth: MonthlyRow | null }[] = [];
  if (period) {
    for (const s of walletTargets) {
      const r = await getShokuseiPl(s.id, period.id, { today });
      const monthlyPl = await getShokuseiMonthly(s.id, period, r);
      wallets.push({
        id: s.id,
        name: s.name,
        wallet: r.wallet,
        unapprovedHours: r.unapproved.hours,
        thisMonth: monthlyPl?.rows.find((m) => m.month === thisMonth) ?? null,
      });
    }
  }
  const activeWallets = wallets.filter((w) => w.wallet.budget !== 0 || w.wallet.used !== 0 || w.wallet.committed !== 0);
  const quietCount = wallets.length - activeWallets.length;
  const shokuseiName = new Map(shokuseiRows.map((s) => [s.id, s.name]));
  // 担当が自分のオーダーは自分のタスクの行に添える。担当が決まっていないものだけを「受けたオーダー」に出す
  const orderNoteByTask = new Map(
    orders
      .filter((o) => o.task.assigneeMemberId === subjectId)
      .map((o) => [o.task.id, `${shokuseiName.get(o.requesterShokuseiId) ?? "—"}からのオーダー・${o.task.orderAmount !== null ? man(o.task.orderAmount) : "金額未定"}`]),
  );
  const unassignedOrders = orders.filter((o) => o.task.assigneeMemberId === null);

  const ledgerHref = self ? "/ledger" : `/ledger?member=${subjectId}`;
  const who = self ? "自分" : "担当";

  return (
    <>
      <p className="mb-4 text-sm text-muted">
        {period ? `${period.label}（${formatDate(period.startDate, { withYear: true })}〜${formatDate(period.endDate, { withYear: true })}）・` : ""}今週 {formatDate(week)}〜{formatDate(sunday)}
      </p>

      {/* 開いたときにタイルを左から順に出す（ig-motion の group）。各タイルは包みの高さいっぱいに伸ばす */}
      <Group className="mb-8 grid grid-cols-5 gap-3" itemClassName="grid">
        <Tile
          label="今週のログ"
          value={`${formatHours(weekTotal)} / ${formatHours(cap.hours)}`}
          sub={
            weekLogs.length === 0
              ? "まだ書いていません"
              : `${weekLogs.length} 行${weekUnapproved > 0 ? `・承認待ち ${formatHours(weekUnapproved)}` : "・すべて承認済み"}`
          }
          tone={weekLogs.length === 0 ? "warning" : undefined}
          href={self ? "/log" : undefined}
        />
        <Tile
          label={`今月（${monthLabel(thisMonth)}）の時間（承認済み）`}
          value={monthRow ? formatHours(monthRow.approved.hours) : "—"}
          sub={[
            monthRow ? (showYen ? `コスト ${monthRow.approved.missingWage ? `${man(monthRow.approved.cost)}＋時給なし` : man(monthRow.approved.cost)}` : null) : "今期の外の月",
            monthTasks.length > 0 ? `今月締め切り 完了 ${monthDone} / ${monthTasks.length}` : "今月締め切りのタスクなし",
          ]
            .filter((x) => x !== null)
            .join("・")}
        />
        <Tile
          label={`今月の残業${overtime.fixedHours !== null ? `（固定 ${formatHours(overtime.fixedHours)}）` : ""}`}
          value={formatHours(overtime.overtimeHours)}
          sub={
            overtime.remainingHours === null
              ? "勤務ルールが未登録です"
              : overtime.exceeded
                ? `固定残業を ${formatHours(-overtime.remainingHours)} 超えています`
                : `固定残業まで残り ${formatHours(overtime.remainingHours)}（未承認を含む）`
          }
          tone={overtime.exceeded ? "warning" : undefined}
          href={self ? "/log" : undefined}
        />
        <Tile
          label="今期の時間（承認済み）"
          value={my ? formatHours(my.hours) : "—"}
          sub={
            my
              ? [
                  showYen ? `コスト ${man(my.cost)}${my.missingWage ? "＋時給なし" : ""}` : null,
                  my.overtimeHours > 0 ? `うち残業 ${formatHours(my.overtimeHours)}` : null,
                  my.unapprovedHours > 0 ? `ほかに未承認 ${formatHours(my.unapprovedHours)}` : null,
                ]
                  .filter((x) => x !== null)
                  .join("・") || undefined
              : undefined
          }
          href={ledgerHref}
        />
        {pending.length > 0 ? (
          <Tile label="承認待ちのログ" value={`${pending.length} 行`} sub={`合計 ${formatHours(sumHours(pending.map((p) => p.hours)))}`} tone="warning" href="/log" />
        ) : (
          <Tile label="参加プロジェクト" value={`${joined.length} 件`} sub={overdueCount > 0 ? `遅れているタスク ${overdueCount}` : "遅れているタスクなし"} />
        )}
      </Group>

      <div className="mb-12 grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-6">
        <section>
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3>{who}のタスク</h3>
            {overdueCount > 0 ? (
              <span className="flex items-center gap-1 text-sm text-error">
                <Warning size={16} />
                遅れ {overdueCount} 件
              </span>
            ) : (
              <span className="text-sm text-muted">終わっていない担当タスク {tasks.length} 件</span>
            )}
          </div>
          {tasks.length === 0 ? (
            <EmptyState icon={<CheckCircle size={32} />} title="終わっていない担当タスクはありません" />
          ) : (
            <div className="flex flex-col gap-4">
              {groups.map((g) => {
                const head = g.items.slice(0, COLLAPSIBLE.has(g.group) ? COLLAPSE_AFTER : g.items.length);
                const rest = g.items.slice(head.length);
                const table = (rows: typeof g.items) => (
                  <TaskTable rows={rows} today={today} orderNote={(id) => orderNoteByTask.get(id) ?? null} projectName={(id) => projectById.get(id)?.name ?? ""} companyName={(id) => {
                    const cid = projectById.get(id)?.companyId;
                    return cid ? companyNames.get(cid) ?? null : null;
                  }} />
                );
                return (
                  <div key={g.group}>
                    <h4 className={`mb-2 flex items-baseline gap-2 text-sm font-semibold ${g.group === "overdue" ? "text-error" : ""}`}>
                      {DEADLINE_GROUP_LABEL[g.group]}
                      <span className="num font-normal text-muted">{g.items.length} 件</span>
                    </h4>
                    {table(head)}
                    {rest.length > 0 ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-sm text-muted">ほか {rest.length} 件を見る</summary>
                        <div className="mt-2">{table(rest)}</div>
                      </details>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
          {self ? (
            <div className="mt-3">
              <ButtonLink href="/log" size="sm" icon={<NotePencil size={16} />}>
                今週のログを書く
              </ButtonLink>
            </div>
          ) : null}
        </section>

        <section>
          <h3 className="mb-3">参加プロジェクト</h3>
          {joined.length === 0 ? (
            <EmptyState title="参加しているプロジェクトはありません" />
          ) : (
            <Card className="!p-4">
              <ul className="flex flex-col gap-2">
                {statusCounts.map((c) => (
                  <li key={c.status} className="flex items-center justify-between gap-2">
                    <Badge status={c.status} />
                    <span className="num font-semibold">{c.n} 件</span>
                  </li>
                ))}
              </ul>
              <ul className="mt-4 flex flex-col gap-1 text-sm">
                {joined
                  .sort((a, b) => PROJECT_STATUS[b.status].order - PROJECT_STATUS[a.status].order)
                  .map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2">
                      <Link href={`/p/${p.id}`} className="flex min-w-0 items-center gap-1"><ItemIcon icon={p.icon} className="shrink-0" /><ShokuseiTag name={projectShokusei(p.shokuseiId)} /><span className="truncate">{p.name}</span></Link>
                      <Badge status={p.status} />
                    </li>
                  ))}
              </ul>
            </Card>
          )}
        </section>
      </div>

      {myProjects.length > 0 ? <MyProjects stats={myProjects} showYen={showYen} title="職制のプロジェクト" shokuseiName={projectShokusei} /> : null}

      {companyProjects.length > 0 ? <CompanyProjects rows={companyProjects} memberId={subjectId} today={today} self={self} /> : null}

      {unassignedOrders.length > 0 ? <ReceivedOrders orders={unassignedOrders} today={today} shokuseiName={(id) => shokuseiName.get(id) ?? "—"} /> : null}

      {monthly && period ? <Monthly monthly={monthly} showYen={showYen} thisMonth={thisMonth} months={periodMonths(period.startDate, period.endDate)} title={self ? "月ベース（自分の月別）" : "月ベース（月別）"} /> : null}

      {wallets.length > 0 ? (
        <section>
          <div className="mb-3 flex items-baseline gap-3">
            <h3>職制の財布</h3>
            <span className="text-sm text-muted">使える残り = 予算 − 使った − 約束済み（人件費の約束済みは見込み）。今月の利益は PL の月別と同じ数え方</span>
          </div>
          <Table
            head={
              <tr>
                <Th>職制</Th>
                <Th className="w-[34%]">内訳</Th>
                <Th num>予算</Th>
                <Th num>使った</Th>
                <Th num>約束済み</Th>
                <Th num>使える残り</Th>
                <Th num>今月の利益（目標）</Th>
              </tr>
            }
          >
            {activeWallets.map((w) => (
              <tr key={w.id}>
                <Td>
                  <Link href={`/pl?shokusei=${w.id}&period=${period!.id}`} className="font-medium">{w.name}</Link>
                  {w.unapprovedHours > 0 ? <div className="text-xs text-warning">未承認 {formatHours(w.unapprovedHours)}</div> : null}
                </Td>
                <Td><WalletBar wallet={w.wallet} compact /></Td>
                <Td num>{man(w.wallet.budget)}</Td>
                <Td num>{man(w.wallet.used)}</Td>
                <Td num>{man(w.wallet.committed)}</Td>
                <Td num className={`font-semibold ${w.wallet.remaining < 0 ? "text-error" : ""}`}>{man(w.wallet.remaining)}</Td>
                <Td num>
                  {w.thisMonth ? (
                    <Link href={`/pl?shokusei=${w.id}&period=${period!.id}#monthly`} className="no-underline">
                      <span className={w.thisMonth.actual.profit < 0 ? "text-error" : ""}>{man(w.thisMonth.actual.profit)}</span>
                      <span className="ml-1 text-xs text-muted">（{w.thisMonth.plan ? man(w.thisMonth.plan.profit) : "目標なし"}）</span>
                    </Link>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
          <div className="mt-2 flex flex-wrap gap-x-4 text-xs text-muted">
            <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-[2px] bg-text" aria-hidden />使った</span>
            <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-[2px] bg-muted" aria-hidden />約束済み</span>
            <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-[2px] bg-surface-3" aria-hidden />使える残り</span>
            {quietCount > 0 ? <span>予算も支出も無い {quietCount} 職制は省いています</span> : null}
          </div>
        </section>
      ) : null}
    </>
  );
}

function TaskTable({
  rows,
  today,
  orderNote,
  projectName,
  companyName,
}: {
  rows: { id: number; title: string; projectId: number; dueDate: string | null; status: keyof typeof TASK_STATUS }[];
  today: string;
  orderNote: (taskId: number) => string | null;
  projectName: (projectId: number) => string;
  companyName: (projectId: number) => string | null;
}) {
  return (
    <Table
      head={
        <tr>
          <Th className="w-[88px]">締め切り</Th>
          <Th>タスク</Th>
          <Th>仕事</Th>
          <Th className="w-[96px]">状態</Th>
        </tr>
      }
    >
      {rows.map((t) => {
        const late = t.dueDate !== null && t.dueDate < today;
        const company = companyName(t.projectId);
        return (
          <tr key={t.id}>
            <Td className={`tabular-nums whitespace-nowrap ${late ? "font-semibold text-error" : ""}`}>{formatDate(t.dueDate)}</Td>
            <Td className={late ? "font-semibold" : ""}>
              {t.title}
              {orderNote(t.id) ? <div className="text-xs font-normal text-muted">{orderNote(t.id)}</div> : null}
            </Td>
            <Td>
              <Link href={`/p/${t.projectId}`}>{projectName(t.projectId)}</Link>
              {company ? <div className="text-xs text-muted">{company}</div> : null}
            </Td>
            <Td>
              <Badge tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</Badge>
            </Td>
          </tr>
        );
      })}
    </Table>
  );
}

function ReceivedOrders({ orders, today, shokuseiName }: { orders: MyReceivedOrder[]; today: string; shokuseiName: (id: number) => string }) {
  return (
    <section className="mb-12">
      <div className="mb-3 flex items-baseline gap-3">
        <h3>受けたオーダー</h3>
        <span className="text-sm text-muted">他の職制から頼まれ、担当がまだ決まっていないもの {orders.length} 件（担当が自分のものは上の自分のタスクにあります）</span>
      </div>
      <Table
        head={
          <tr>
            <Th>依頼元職制</Th>
            <Th>タスク</Th>
            <Th>仕事</Th>
            <Th>締め切り</Th>
            <Th num>合意金額</Th>
            <Th>返事</Th>
          </tr>
        }
      >
        {orders.map(({ task: t, project: p, requesterShokuseiId }) => (
          <tr key={t.id}>
            <Td className="whitespace-nowrap">{shokuseiName(requesterShokuseiId)}</Td>
            <Td>
              <ItemIcon icon={t.icon} className="mr-1 inline align-[-2px]" />
              {t.title}
            </Td>
            <Td>
              <Link href={`/p/${p.id}`}>
                <ItemIcon icon={p.icon} className="mr-1 inline align-[-2px]" />
                {p.name}
              </Link>
            </Td>
            <Td className={`tabular-nums whitespace-nowrap ${t.dueDate !== null && t.dueDate < today ? "font-semibold text-error" : ""}`}>{formatDate(t.dueDate, { withYear: true })}</Td>
            <Td num title={t.orderAmount !== null ? formatYen(t.orderAmount) : undefined}>{t.orderAmount !== null ? man(t.orderAmount) : "未定"}</Td>
            <Td className="whitespace-nowrap">
              {(() => {
                const r = orderResponseOf(t);
                return r === "none" ? "—" : <Badge tone={orderResponseTone(r)}>{orderResponseLabel(r)}</Badge>;
              })()}
            </Td>
          </tr>
        ))}
      </Table>
    </section>
  );
}

function Monthly({
  monthly,
  showYen,
  thisMonth,
  months,
  title,
}: {
  monthly: PersonalMonthly;
  /** 円の列を出すか（cost.viewByMember）。 */
  showYen: boolean;
  thisMonth: string;
  months: string[];
  title: string;
}) {
  const cost = (c: { cost: number; missingWage: boolean }) => (c.missingWage ? `${man(c.cost)}＋時給なし` : man(c.cost));
  const hoursOrDash = (h: number | null) => (h === null ? "—" : formatHours(h));
  return (
    <section className="mb-12">
      <div className="mb-3 flex items-baseline gap-3">
        <h3>{title}</h3>
        <span className="text-sm text-muted">ログは週の月曜が入る月に数えます（期に入るかどうかと同じ決め方）。前年は前年同月の承認済み時間</span>
      </div>
      <Table
        head={
          <tr>
            <Th>月</Th>
            <Th num>時間（承認済み）</Th>
            <Th num>うち残業</Th>
            <Th num>未承認</Th>
            {showYen ? <Th num>コスト</Th> : null}
            <Th num>前年同月の時間</Th>
          </tr>
        }
      >
        {monthly.rows.map((r) => {
          const cur = r.month === thisMonth ? "!bg-surface-3 font-semibold" : "";
          return (
            <tr key={r.month}>
              <Td className={cur}>
                {monthLabel(r.month)}
                {r.month === thisMonth ? <span className="ml-2 text-xs font-normal text-muted">今月</span> : null}
              </Td>
              <Td num className={cur}>{formatHours(r.approved.hours)}</Td>
              <Td num className={cur}>{r.approved.overtimeHours > 0 ? formatHours(r.approved.overtimeHours) : "—"}</Td>
              <Td num className={`${cur} ${r.pendingHours > 0 ? "text-warning" : "text-muted"}`}>{r.pendingHours > 0 ? formatHours(r.pendingHours) : "—"}</Td>
              {showYen ? <Td num className={cur}>{cost(r.approved)}</Td> : null}
              <Td num className={`${cur} text-muted`} title={shiftMonth(r.month, -12)}>{hoursOrDash(r.prevYearHours)}</Td>
            </tr>
          );
        })}
        <tr>
          <Td className="!bg-surface-2 font-semibold">半期計（{monthLabel(months[0])}〜{monthLabel(months[months.length - 1])}）</Td>
          <Td num className="!bg-surface-2 font-semibold">{formatHours(monthly.total.approved.hours)}</Td>
          <Td num className="!bg-surface-2 font-semibold">{monthly.total.approved.overtimeHours > 0 ? formatHours(monthly.total.approved.overtimeHours) : "—"}</Td>
          <Td num className="!bg-surface-2 font-semibold">{monthly.total.pendingHours > 0 ? formatHours(monthly.total.pendingHours) : "—"}</Td>
          {showYen ? <Td num className="!bg-surface-2 font-semibold">{cost(monthly.total.approved)}</Td> : null}
          <Td num className="!bg-surface-2 font-semibold">{hoursOrDash(monthly.total.prevYearHours)}</Td>
        </tr>
      </Table>
    </section>
  );
}

/** プロジェクト名の頭に添える、どこの職制のプロジェクトか。 */
function ShokuseiTag({ name }: { name: string }) {
  return <span className="shrink-0 whitespace-nowrap rounded-sm bg-surface-2 px-1.5 py-0.5 text-xs text-muted">{name}</span>;
}

function MyProjects({ stats, showYen, title, shokuseiName }: { stats: MyProjectStat[]; showYen: boolean; title: string; shokuseiName: (id: number) => string }) {
  const pct = (v: number | null) => (v === null ? "—" : formatPct(Math.round(v * 10) / 10));
  const sorted = [...stats].sort((a, b) => PROJECT_STATUS[b.status].order - PROJECT_STATUS[a.status].order || b.mine.approved.hours - a.mine.approved.hours);
  return (
    <section className="mb-12">
      <div className="mb-3 flex items-baseline gap-3">
        <h3>{title}</h3>
        <span className="text-sm text-muted">主かメンバーのもの。時間は承認済み。消化率はプロジェクト全員の分 ÷ 予算時間</span>
      </div>
      <Table
        head={
          <tr>
            <Th>プロジェクト</Th>
            <Th>状態</Th>
            <Th num>自分の時間</Th>
            <Th num>うち残業</Th>
            {showYen ? <Th num>自分のコスト</Th> : null}
            <Th num>消化率</Th>
            <Th num>KPI 達成</Th>
          </tr>
        }
      >
        {sorted.map((x) => (
          <tr key={x.id}>
            <Td>
              <span className="mr-2 inline-block align-middle"><ShokuseiTag name={shokuseiName(x.shokuseiId)} /></span>
              <Link href={`/p/${x.id}`}>{x.name}</Link>
              {x.isOwner ? <span className="ml-2"><Badge tone="info">主</Badge></span> : null}
            </Td>
            <Td><Badge status={x.status} /></Td>
            <Td num>
              {formatHours(x.mine.approved.hours)}
              {x.mine.pending.hours > 0 ? <div className="text-xs text-warning">未承認 {formatHours(x.mine.pending.hours)}</div> : null}
            </Td>
            <Td num>{x.mine.approved.overtimeHours > 0 ? formatHours(x.mine.approved.overtimeHours) : "—"}</Td>
            {showYen ? (
              <Td num>{x.mine.approved.missingWage ? <span className="text-error">時給なし</span> : man(x.mine.approved.cost)}</Td>
            ) : null}
            <Td num className={x.summary.consumptionPct !== null && x.summary.consumptionPct > 100 ? "font-semibold text-error" : ""}>
              {x.summary.budgetHours === null ? <span className="text-muted">予算未設定</span> : pct(x.summary.consumptionPct)}
            </Td>
            <Td num>
              {x.summary.kpi.achievementRate === null ? "—" : pct(x.summary.kpi.achievementRate * 100)}
              {x.summary.kpi.judged > 0 ? <div className="text-xs text-muted">判定 {x.summary.kpi.judged} 件</div> : null}
            </Td>
          </tr>
        ))}
      </Table>
    </section>
  );
}

/** 会社のプロジェクト（会社DB の写し。読み取り専用）。 */
function CompanyProjects({
  rows,
  memberId,
  today,
  self,
}: {
  rows: (MemberCompanyProject & { linkedProjectId: number | null })[];
  memberId: number;
  today: string;
  self: boolean;
}) {
  const mine = self ? "自分" : "本人";
  return (
    <section className="mb-12">
      <div className="mb-3 flex items-baseline gap-3">
        <h3>会社のプロジェクト</h3>
        <span className="text-sm text-muted">会社DB（スプレッドシートの写し）で責任者か、終わっていないタスクの担当・関わる人のもの。数は{mine}の担当で終わっていないタスク。押すと会社DB のタスクを開きます（職制で受けたものは職制のプロジェクトを開きます）</span>
      </div>
      <Table
        head={
          <tr>
            <Th>会社</Th>
            <Th>PJ ID</Th>
            <Th>プロジェクト</Th>
            <Th>役割</Th>
            <Th num>{mine}の担当</Th>
            <Th num>うち期日切れ</Th>
            <Th>いちばん近い期日</Th>
            <Th>状態</Th>
          </tr>
        }
      >
        {rows.map((r) => (
          <tr key={`${r.companyId}:${r.pjId ?? ""}`}>
            <Td className="whitespace-nowrap">{r.companyName}</Td>
            <Td className="whitespace-nowrap tabular-nums">{r.pjId ?? "—"}</Td>
            <Td className="min-w-48">
              <Link href={r.linkedProjectId !== null ? `/p/${r.linkedProjectId}` : memberCompanyProjectHref(r, memberId)}>{r.name || "（名前なし）"}</Link>
              {r.linkedProjectId !== null ? (
                <span className="ml-2 align-middle"><Badge tone="info">職制で受けた</Badge></span>
              ) : null}
            </Td>
            <Td className="whitespace-nowrap">
              <span className="flex flex-wrap gap-1">
                {r.roles.map((role) => (
                  <Badge key={role} tone={role === "owner" ? "info" : "default"}>
                    {COMPANY_PROJECT_ROLE_LABEL[role]}
                  </Badge>
                ))}
              </span>
            </Td>
            <Td num>{r.myOpen > 0 ? r.myOpen : "—"}</Td>
            <Td num>{r.myOverdue > 0 ? <span className="font-semibold text-error">{r.myOverdue}</span> : "—"}</Td>
            <Td className={`tabular-nums whitespace-nowrap ${r.nextDue !== null && r.nextDue < today ? "font-semibold text-error" : ""}`}>
              {formatDate(r.nextDue, { withYear: true })}
            </Td>
            <Td>{r.status ? <Badge tone={taskStatusTone(r.status)}>{r.status}</Badge> : <span className="text-muted">—</span>}</Td>
          </tr>
        ))}
      </Table>
    </section>
  );
}

function Tile({ label, value, sub, tone, href }: { label: string; value: string; sub?: string; tone?: "warning"; href?: string }) {
  const body = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div className="tabular-nums mt-1 font-display text-2xl font-semibold">{value}</div>
      {sub ? <div className={`mt-1 text-xs ${tone === "warning" ? "text-warning" : "text-muted"}`}>{sub}</div> : null}
    </>
  );
  const cls = "block rounded-[var(--r)] bg-surface px-4 py-3 no-underline transition-colors hover:bg-surface-2";
  return href ? (
    <Link href={href} className={cls}>{body}</Link>
  ) : (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">{body}</div>
  );
}
