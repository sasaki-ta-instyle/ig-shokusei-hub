/**
 * 今週やること（ig-onoff の /）。未完了の手順を 期限切れ / 今週 / 来週 / 再来週以降 / 期日なし に分けて並べる（進行中の案件だけ）。
 * 誰の分か（?who=）：自分（自分が担当 ＋ 自分の担当区分の担当者未定）・担当区分ごと・担当者ごと・全員。
 * 更新が近い契約（30 日以内）も出す。「自分」では自分の担当区分のサービスだけ。
 * 作るアカウント（職制ハブのインフラにあって利用中のアカウントが無いもの。lib/onoff/infra-load.ts）の件数も出し、その一覧へつなぐ。
 */
import { Group } from "@/components/motion/Group";
import Link from "next/link";
import { and, asc, eq, inArray, lte, type SQL } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { Badge, EmptyState, PageHeader, Tabs } from "@/components/ui";
import { addDays, daysUntil, fmtDate, todayJst } from "@/lib/onoff/dates";
import { loadMissingAccounts } from "@/lib/onoff/infra-load";
import { endOfWeek } from "@/lib/onoff/schedule";
import { attachHubMembers, loadHubOptions, loadOnoffMembers, loadTasks, mineCondition } from "@/lib/onoff/task-queries";
import { isHubKey } from "@/lib/onoff/options";
import { homeBucket, readWho, toTaskView, whoKey, type TaskView } from "@/lib/onoff/task-view";
import { TaskRow } from "./_components/TaskRow";
import { WhoPicker } from "./_components/WhoPicker";
import { Stat } from "./_components/ui";
import { requireOnoffPage } from "./_lib/guard";

export default async function OnoffHomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireOnoffPage();
  const sp = await searchParams;
  const who = readWho(sp.who);
  const T = schema.hrCaseTasks;
  const S = schema.hrServices;
  const [teams, members, myTeams, missing] = await Promise.all([
    db.select().from(schema.hrTeams).orderBy(asc(schema.hrTeams.sortOrder), asc(schema.hrTeams.id)),
    loadOnoffMembers(),
    db.select({ teamId: schema.hrTeamMembers.teamId }).from(schema.hrTeamMembers).where(eq(schema.hrTeamMembers.memberId, actor.id)),
    loadMissingAccounts(db),
  ]);
  const myTeamIds = myTeams.map((t) => t.teamId);

  let scope: SQL | undefined;
  let scopeLabel: string;
  if (who.kind === "team") {
    scope = eq(T.teamId, who.id);
    scopeLabel = `${teams.find((t) => t.id === who.id)?.name ?? ""}の手順`;
  } else if (who.kind === "member") {
    scope = eq(T.assigneeId, who.id);
    scopeLabel = `${members.find((m) => m.id === who.id)?.name ?? ""}さんの担当`;
  } else if (who.kind === "all") {
    scope = undefined;
    scopeLabel = "全員分";
  } else {
    scope = mineCondition(actor.id);
    scopeLabel = "自分の担当（担当区分の担当者未定分を含む）";
  }
  const rows = await attachHubMembers(await loadTasks(and(scope, eq(T.status, "TODO"), eq(schema.hrCases.status, "ACTIVE"))));

  const hubOptions = rows.some((r) => isHubKey(r.t.inputKey)) ? await loadHubOptions() : undefined;
  const today = todayJst();
  const weekEnd = endOfWeek(today);
  const nextWeekEnd = addDays(weekEnd, 7);
  const buckets: { key: string; title: string; hint?: string; items: TaskView[] }[] = [
    { key: "overdue", title: "期限切れ", items: [] },
    { key: "week", title: "今週", hint: `${fmtDate(weekEnd)}まで`, items: [] },
    { key: "next", title: "来週", hint: `${fmtDate(nextWeekEnd)}まで`, items: [] },
    { key: "later", title: "再来週以降", items: [] },
    { key: "none", title: "期日なし（確定後すぐ）", items: [] },
  ];
  for (const r of rows) buckets[homeBucket(r.t.dueDate, today, weekEnd, nextWeekEnd)].items.push(toTaskView(r, today));

  // 更新が近い契約（30 日以内）。「自分」では自分の担当区分のサービスだけ
  const teamFilter = who.kind === "me" ? (myTeamIds.length ? inArray(S.teamId, myTeamIds) : eq(S.id, -1)) : who.kind === "team" ? eq(S.teamId, who.id) : undefined;
  const renewals = await db
    .select({ id: S.id, name: S.name, renewalDate: S.renewalDate })
    .from(S)
    .where(and(eq(S.active, true), lte(S.renewalDate, addDays(today, 30)), teamFilter))
    .orderBy(asc(S.renewalDate));

  const filters = [{ key: "me", label: "自分" }, ...teams.map((t) => ({ key: `team-${t.id}`, label: t.name })), { key: "all", label: "全員" }];

  return (
    <>
      <PageHeader eyebrow="THIS WEEK" title="今週やること" description={`${scopeLabel}・今日は ${fmtDate(today, true)}`} />

      {/* 4 枚は左から順に出す（ig-motion の group） */}
      <Group className="mb-6 grid grid-cols-4 gap-4" itemClassName="grid">
        <Stat label="期限切れ" value={buckets[0].items.length} tone={buckets[0].items.length ? "warn" : undefined} />
        <Stat label="今週の期日" value={buckets[1].items.length} />
        <Stat label="未完了の手順（合計）" value={rows.length} />
        <Link href="/onoff/services/missing" className="block text-inherit no-underline">
          <Stat label="作るアカウント" value={missing.length} sub="職制ハブのツールにあって、アカウントが無いもの" tone={missing.length ? "warn" : undefined} />
        </Link>
      </Group>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <Tabs ariaLabel="表示する担当" active={whoKey(who)} items={filters.map((f) => ({ key: f.key, label: f.label, href: f.key === "me" ? "/onoff" : `/onoff?who=${f.key}` }))} />
        <WhoPicker members={members} current={who.kind === "member" ? who.id : null} />
      </div>

      {renewals.length > 0 ? (
        <div className="card mb-6 flex flex-col gap-2">
          <strong>更新が近い契約</strong>
          {renewals.map((s) => {
            const left = daysUntil(s.renewalDate!, today);
            const label = `${fmtDate(s.renewalDate, true)}（${left < 0 ? `${-left} 日過ぎています` : `あと ${left} 日`}）`;
            return (
              <div key={s.id} className="flex justify-between gap-4 text-sm">
                <Link href={`/onoff/services/${s.id}`}>{s.name}</Link>
                {left <= 14 ? <Badge tone="error">{label}</Badge> : <span>{label}</span>}
              </div>
            );
          })}
          <span className="text-xs text-muted">更新の手続きが済んだら、サービスのページで「更新済みにする」を押すと次回の日付に進みます。</span>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState title="未完了の手順はありません。" />
      ) : (
        <div className="flex flex-col gap-8">
          {buckets
            .filter((b) => b.items.length)
            .map((b) => (
              <section key={b.key} className="flex flex-col gap-2">
                <h4 className={`flex items-baseline gap-3 ${b.key === "overdue" ? "text-error" : ""}`}>
                  {b.title}
                  <span className="text-sm font-normal text-muted">
                    {b.items.length}件{b.hint ? `・${b.hint}` : ""}
                  </span>
                </h4>
                <ul className="flex flex-col gap-2">
                  {b.items.map((t) => (
                    <TaskRow key={t.id} t={t} members={members} showCase hubOptions={hubOptions} />
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
    </>
  );
}
