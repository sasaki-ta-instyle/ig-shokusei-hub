/**
 * ダッシュボード（spec §5 `/`）。
 * 自分の今週のタスク（締め切り順・遅れは強調）、今週のログ、自分の今期の時間とコスト、参加プロジェクトのステータス。
 * 職制 PL を見られる人（pl.view）には担当職制ごとの財布、承認できる人には承認待ちログ数。
 * 数字の出どころは lib/pl（実績は承認済みのログだけ）。
 */
import Link from "next/link";
import { and, asc, eq, inArray, isNull, not } from "drizzle-orm";
import { CheckCircle, NotePencil, Warning } from "@phosphor-icons/react/dist/ssr";
import { db, schema } from "@/db/client";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { WalletBar } from "@/components/stage3/WalletBar";
import { TASK_CLOSED_STATUSES, TASK_STATUS } from "@/lib/status";
import { can } from "@/lib/authz";
import { weekCapacity } from "@/lib/capacity";
import { addDays, mondayOf, todayIso } from "@/lib/dates";
import { formatDate, formatHours, formatManAuto, formatYen } from "@/lib/format";
import { sumHours, type Wallet } from "@/lib/pl";
import { getCurrentPeriod, getMemberLedger, getShokuseiPl } from "@/lib/pl/queries";
import { requireActorPage } from "@/lib/session";
import { PROJECT_STATUS, PROJECT_STATUSES } from "@/lib/status";
import { getMyWeekLogs, getPendingForApprover, getVisibleProjects } from "./log/_lib/queries";

const man = formatManAuto;

export default async function HomePage() {
  const actor = await requireActorPage();
  const today = todayIso();
  const week = mondayOf(today);
  const sunday = addDays(week, 6);
  const period = await getCurrentPeriod();

  const [projects, weekLogs, pending, myTasks, shokuseiRows, participation] = await Promise.all([
    getVisibleProjects(actor),
    getMyWeekLogs(actor.id, week),
    getPendingForApprover(actor),
    db
      .select({
        id: schema.tasks.id,
        title: schema.tasks.title,
        projectId: schema.tasks.projectId,
        startDate: schema.tasks.startDate,
        dueDate: schema.tasks.dueDate,
        status: schema.tasks.status,
      })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.assigneeMemberId, actor.id), isNull(schema.tasks.completedAt), not(inArray(schema.tasks.status, [...TASK_CLOSED_STATUSES])))),
    db
      .select({ id: schema.shokusei.id, name: schema.shokusei.name })
      .from(schema.shokusei)
      .where(isNull(schema.shokusei.archivedAt))
      .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    db.select({ projectId: schema.projectMembers.projectId }).from(schema.projectMembers).where(eq(schema.projectMembers.memberId, actor.id)),
  ]);

  // 今週のタスク：未完了で、開始が今週の日曜まで（開始日なしは締め切りが今週の日曜までのもの）。締め切り順
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const tasks = myTasks
    .filter((t) => projectById.has(t.projectId))
    .filter((t) => (t.startDate !== null ? t.startDate <= sunday : t.dueDate !== null && t.dueDate <= sunday))
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.id - b.id);
  const overdueCount = tasks.filter((t) => t.dueDate !== null && t.dueDate < today).length;

  // 参加プロジェクトのステータス件数
  const joinedIds = new Set(participation.map((p) => p.projectId));
  const joined = projects.filter((p) => joinedIds.has(p.id));
  const statusCounts = PROJECT_STATUSES.map((s) => ({ status: s, n: joined.filter((p) => p.status === s).length })).filter((c) => c.n > 0);

  // 今週のログ
  const cap = weekCapacity(week);
  const weekTotal = sumHours(weekLogs.map((l) => l.hours));
  const weekUnapproved = sumHours(weekLogs.filter((l) => l.approvedAt === null).map((l) => l.hours));

  // 今期の時間とコスト（台帳と同じ計算）
  const my = period ? (await getMemberLedger(actor.id, period.id)).ledger.total : null;

  // 職制ごとの財布（pl.view の職制だけ）
  const walletTargets = shokuseiRows.filter((s) => can(actor, "pl.view", { shokuseiId: s.id }));
  const wallets: { id: number; name: string; wallet: Wallet; unapprovedHours: number }[] = [];
  if (period) {
    for (const s of walletTargets) {
      try {
        const r = await getShokuseiPl(s.id, period.id, { today });
        wallets.push({ id: s.id, name: s.name, wallet: r.wallet, unapprovedHours: r.unapproved.hours });
      } catch (err) {
        if (!(err instanceof Error && err.message.startsWith("社内時間単価が未登録"))) throw err;
      }
    }
  }
  const activeWallets = wallets.filter((w) => w.wallet.budget !== 0 || w.wallet.used !== 0 || w.wallet.committed !== 0);
  const quietCount = wallets.length - activeWallets.length;

  return (
    <>
      <PageHeader eyebrow="HOME" title={`${actor.name}さんのホーム`} description={period ? `${period.label}（${formatDate(period.startDate, { withYear: true })}〜${formatDate(period.endDate, { withYear: true })}）・今週 ${formatDate(week)}〜${formatDate(sunday)}` : undefined} />

      <div className="mb-8 grid grid-cols-4 gap-3">
        <Tile
          label="今週のログ"
          value={`${formatHours(weekTotal)} / ${formatHours(cap.hours)}`}
          sub={
            weekLogs.length === 0
              ? "まだ書いていません"
              : `${weekLogs.length} 行${weekUnapproved > 0 ? `・承認待ち ${formatHours(weekUnapproved)}` : "・すべて承認済み"}`
          }
          tone={weekLogs.length === 0 ? "warning" : undefined}
          href="/log"
        />
        <Tile
          label="今期の時間（承認済み）"
          value={my ? formatHours(my.hours) : "—"}
          sub={my && my.unapprovedHours > 0 ? `ほかに未承認 ${formatHours(my.unapprovedHours)}` : "台帳と同じ数字"}
          href="/ledger"
        />
        <Tile label="今期のコスト" value={my ? man(my.cost) : "—"} sub={my ? `${formatYen(my.cost)}（時間 × 職制の単価）` : undefined} href="/ledger" />
        {pending.length > 0 ? (
          <Tile label="承認待ちのログ" value={`${pending.length} 行`} sub={`合計 ${formatHours(sumHours(pending.map((p) => p.hours)))}`} tone="warning" href="/log" />
        ) : (
          <Tile label="参加プロジェクト" value={`${joined.length} 件`} sub={overdueCount > 0 ? `遅れているタスク ${overdueCount}` : "遅れているタスクなし"} />
        )}
      </div>

      <div className="mb-12 grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-6">
        <section>
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3>今週のタスク</h3>
            {overdueCount > 0 ? (
              <span className="flex items-center gap-1 text-sm text-error">
                <Warning size={16} />
                遅れ {overdueCount} 件
              </span>
            ) : null}
          </div>
          {tasks.length === 0 ? (
            <EmptyState icon={<CheckCircle size={32} />} title="今週の担当タスクはありません" />
          ) : (
            <Table
              head={
                <tr>
                  <Th>締め切り</Th>
                  <Th>タスク</Th>
                  <Th>仕事</Th>
                  <Th>状態</Th>
                </tr>
              }
            >
              {tasks.map((t) => {
                const late = t.dueDate !== null && t.dueDate < today;
                return (
                  <tr key={t.id}>
                    <Td className={`num whitespace-nowrap ${late ? "font-semibold text-error" : ""}`}>
                      {formatDate(t.dueDate)}
                      {late ? <span className="ml-1 text-xs">遅れ</span> : null}
                    </Td>
                    <Td className={late ? "font-semibold" : ""}>{t.title}</Td>
                    <Td>
                      <Link href={`/p/${t.projectId}`}>{projectById.get(t.projectId)?.name}</Link>
                    </Td>
                    <Td>
                      <Badge tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</Badge>
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
          <div className="mt-3">
            <ButtonLink href="/log" size="sm" icon={<NotePencil size={16} />}>
              今週のログを書く
            </ButtonLink>
          </div>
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
                      <Link href={`/p/${p.id}`} className="truncate">{p.name}</Link>
                      <Badge status={p.status} />
                    </li>
                  ))}
              </ul>
            </Card>
          )}
        </section>
      </div>

      {wallets.length > 0 ? (
        <section>
          <div className="mb-3 flex items-baseline gap-3">
            <h3>職制の財布</h3>
            <span className="text-sm text-muted">使える残り = 予算 − 使った − 約束済み（人件費の約束済みは見込み）</span>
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
