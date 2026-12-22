/**
 * サービス 1 つ。利用状況・契約・棚卸し・アカウントの追加・一覧（絞り込み・並べ方・まとめて状態を変える）・
 * 管理画面の CSV との突き合わせ・変更履歴・サービスの設定。
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, count, eq, ilike, ne, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, ButtonLink, EmptyState, PageHeader, Tabs } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { ACCOUNT_STATUS, attrSummary, attrsOf, daysUntil, monthlyCost, serviceFields, yen } from "@/lib/onoff/accounts";
import { fmtDate, isoDate, todayJst } from "@/lib/onoff/dates";
import { loadServiceFormLinks } from "@/lib/onoff/infra-load";
import { loadAuditLogs, loadPersonOptions, loadTeams } from "@/lib/onoff/queries";
import { groupServiceAccounts, readServiceSort, sortServiceAccounts } from "@/lib/onoff/service-accounts";
import { AccountFields } from "../../_components/AccountFields";
import { ReconcilePanel } from "../../_components/ReconcilePanel";
import { ServiceFields } from "../../_components/ServiceFields";
import { BackLink, Check, CheckBadge, Fold, History, STACK_FORM, SectionTitle } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { bulkAccountStatus, createAccount, markServiceChecked, markServiceRenewed, updateAccount, updateService } from "../actions";

const FILTERS = [
  { key: "active", label: "利用中・停止中" },
  { key: "deleted", label: "削除済み" },
  { key: "all", label: "すべて" },
] as const;

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => {
  const v = Object.hasOwn(sp, k) ? sp[k] : undefined;
  return typeof v === "string" ? v.trim() : "";
};

export default async function OnoffServicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  await requireOnoffPage();
  const { id: raw } = await params;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const sp = await searchParams;
  const S = schema.hrServices;
  const A = schema.hrAccounts;
  const P = schema.hrPeople;
  const [row] = await db.select({ s: S, teamName: schema.hrTeams.name }).from(S).innerJoin(schema.hrTeams, eq(schema.hrTeams.id, S.teamId)).where(eq(S.id, Number(raw)));
  if (!row) notFound();
  const { s, teamName } = row;
  const filter = FILTERS.find((f) => f.key === one(sp, "f"))?.key ?? "active";
  const q = one(sp, "q").slice(0, 100);

  const conds: SQL[] = [eq(A.serviceId, s.id)];
  if (filter === "active") conds.push(ne(A.status, "DELETED"));
  if (filter === "deleted") conds.push(eq(A.status, "DELETED"));
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(A.displayName, like), ilike(A.loginId, like), ilike(P.name, like))!);
  }
  const [accountRows, teams, people, counts, logs, templates, links] = await Promise.all([
    db
      .select({ a: A, person: { id: P.id, name: P.name, status: P.status } })
      .from(A)
      .leftJoin(P, eq(P.id, A.personId))
      .where(and(...conds)),
    loadTeams(),
    loadPersonOptions(),
    db.select({ status: A.status, n: count() }).from(A).where(eq(A.serviceId, s.id)).groupBy(A.status),
    loadAuditLogs({ serviceId: s.id }),
    db
      .select({ kind: schema.hrTaskTemplates.kind, title: schema.hrTaskTemplates.title })
      .from(schema.hrTaskTemplates)
      .where(and(eq(schema.hrTaskTemplates.serviceId, s.id), eq(schema.hrTaskTemplates.active, true)))
      .orderBy(asc(schema.hrTaskTemplates.sortOrder), sql`${schema.hrTaskTemplates.id}`),
    loadServiceFormLinks(db, s.id),
  ]);
  const today = todayJst();
  const left = s.renewalDate ? daysUntil(s.renewalDate, today) : null;
  const fields = serviceFields(s);
  const n = (st: string) => counts.find((c) => c.status === st)?.n ?? 0;
  const sortKey = readServiceSort(one(sp, "sort") || undefined, fields);
  const accounts = sortServiceAccounts(
    accountRows.map((r) => ({ ...r.a, person: r.person })),
    fields,
    sortKey,
  );
  const groups = groupServiceAccounts(accounts, fields, sortKey);
  const cost = monthlyCost(s, n("ACTIVE"));
  const href = (p: Record<string, string>) => {
    const u = new URLSearchParams({ ...(filter !== "active" ? { f: filter } : {}), ...(q ? { q } : {}), ...(one(sp, "sort") ? { sort: one(sp, "sort") } : {}), ...p });
    for (const [k, v] of [...u.entries()]) if (!v) u.delete(k);
    return `/onoff/services/${s.id}${u.size ? `?${u}` : ""}`;
  };

  return (
    <>
      <BackLink>
        <Link href="/onoff/services">← アカウント</Link>
      </BackLink>
      <PageHeader
        eyebrow={s.active ? teamName : `${teamName}・使っていない`}
        title={s.name}
        description={`利用中 ${n("ACTIVE")}${
          s.seatLimit != null ? ` / 契約アカウント総数 ${s.seatLimit}（空き ${Math.max(s.seatLimit - n("ACTIVE") - n("STOPPED"), 0)}）` : ""
        }・停止中 ${n("STOPPED")}・削除済み ${n("DELETED")}`}
        actions={
          <>
            {s.renewalDate ? (
              <ActionForm action={markServiceRenewed} submitLabel="更新済みにする（次回へ進める）" submitVariant="secondary">
                <input type="hidden" name="id" value={s.id} />
              </ActionForm>
            ) : null}
            <a href={withBasePath(`/api/onoff/accounts/export?service=${s.id}`)} className="btn btn-secondary">
              CSV で出力
            </a>
            <ButtonLink href={`/onoff/services/import?service=${s.id}`}>CSV で取り込み</ButtonLink>
            {s.adminUrl && /^https?:\/\//i.test(s.adminUrl) ? (
              <a href={s.adminUrl} target="_blank" rel="noreferrer" className="btn btn-secondary">
                管理画面を開く
              </a>
            ) : null}
          </>
        }
      />

      <div className="-mt-4 mb-6 flex flex-col gap-2 text-sm">
        {s.seatLimit != null && n("ACTIVE") + n("STOPPED") > s.seatLimit ? (
          <span>
            <Badge tone="error">契約数を超えています</Badge>
          </span>
        ) : null}
        {s.renewalDate || cost != null ? (
          <p className="flex flex-wrap items-center gap-3">
            {s.renewalDate ? (
              left != null && left <= 30 ? (
                <Badge tone="error">
                  次の更新 {fmtDate(s.renewalDate, true)}
                  {s.billing ? `（${s.billing}）` : ""}・あと {left} 日
                </Badge>
              ) : (
                <span>
                  次の更新 {fmtDate(s.renewalDate, true)}
                  {s.billing ? `（${s.billing}）` : ""}
                </span>
              )
            ) : null}
            {cost != null ? <span>月額の概算 {yen(cost)}</span> : null}
          </p>
        ) : null}
        <p className="flex items-center gap-2">
          <CheckBadge s={s} today={today} withYear />
          {s.checkedBy ? <span className="text-muted">{s.checkedBy}</span> : null}
        </p>
        {s.note ? <p className="whitespace-pre-wrap">{s.note}</p> : null}
        <p className="text-muted">
          {templates.length
            ? `入社・退職の手順：${templates.map((t) => `${t.kind === "JOIN" ? "入社" : "退職"}「${t.title}」`).join("、")}`
            : "入社・退職の手順には入っていません"}
        </p>
      </div>

      <div className="flex flex-col gap-6">
        <Fold title="アカウントを追加">
          <ActionForm action={createAccount} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
            <input type="hidden" name="serviceId" value={s.id} />
            <AccountFields fields={fields} people={people} />
          </ActionForm>
        </Fold>

        <div className="flex items-center justify-between gap-4">
          <Tabs ariaLabel="状態" active={filter} items={FILTERS.map((f) => ({ key: f.key, label: f.label, href: href({ f: f.key === "active" ? "" : f.key }) }))} />
          <form className="flex items-center gap-2" action={withBasePath(`/onoff/services/${s.id}`)}>
            {filter !== "active" ? <input type="hidden" name="f" value={filter} /> : null}
            <input name="q" className="input w-64" defaultValue={q} placeholder="名前・アドレスで探す" aria-label="名前・アドレスで探す" />
            <button className="btn btn-secondary btn-sm" type="submit">
              探す
            </button>
          </form>
        </div>

        {fields.length > 0 ? (
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted">並べ方：</span>
            <Tabs
              ariaLabel="並べ方"
              active={sortKey}
              items={[
                { key: "name", label: "名前", href: href({ sort: "name" }) },
                ...fields.filter((f) => f.type !== "multi").map((f) => ({ key: `attr:${f.key}`, label: f.label, href: href({ sort: `attr:${f.key}` }) })),
              ]}
            />
          </div>
        ) : null}

        {accounts.length === 0 ? (
          <EmptyState title="該当するアカウントはありません。" />
        ) : (
          <>
            <ActionForm action={bulkAccountStatus} submitLabel="選んだアカウントを変更" id="bulk-accounts" className="card !py-3">
              <span className="text-xs text-muted">チェックしたものを</span>
              <select name="bulkStatus" className="select !w-40" defaultValue="DELETED" aria-label="変更後の状態">
                {Object.entries(ACCOUNT_STATUS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </ActionForm>
            {groups.map((g) => (
              <section key={g.label}>
                {g.label ? <SectionTitle count={g.items.length}>{g.label}</SectionTitle> : null}
                <ul className="flex flex-col gap-2">
                  {g.items.map((a) => {
                    const attrs = attrsOf(a);
                    const summary = attrSummary(fields, attrs);
                    return (
                      <li key={a.id} className={`flex items-start gap-3 ${a.status === "DELETED" ? "opacity-60" : ""}`}>
                        <input type="checkbox" name="accountIds" value={a.id} form="bulk-accounts" className="mt-6" aria-label={`${a.displayName} を選ぶ`} />
                        <div className="min-w-0 flex-1">
                          <Fold
                            title={
                              <>
                                {a.person ? a.person.name : a.displayName}
                                {a.person?.status === "LEFT" && a.status !== "DELETED" ? (
                                  <span className="ml-2">
                                    <Badge tone="error">退職済みの社員</Badge>
                                  </span>
                                ) : null}
                              </>
                            }
                            extra={
                              <>
                                {[a.loginId, a.person ? "" : "社員に紐づいていない", summary, a.note].filter(Boolean).join("　")}
                                <span className="ml-2">
                                  {ACCOUNT_STATUS[a.status]}
                                  {a.status === "DELETED" && a.endedAt ? ` ${fmtDate(a.endedAt)}` : ""}
                                </span>
                              </>
                            }
                          >
                            {a.person ? (
                              <p className="mb-3 text-sm">
                                <Link href={`/onoff/people/${a.person.id}`}>{a.person.name} さんのアカウント一覧</Link>
                              </p>
                            ) : null}
                            <ActionForm action={updateAccount} submitLabel="保存" className={`${STACK_FORM} gap-4`}>
                              <input type="hidden" name="id" value={a.id} />
                              <AccountFields fields={fields} people={people} a={{ ...a, attrs }} />
                            </ActionForm>
                          </Fold>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </>
        )}

        <Fold title="管理画面の利用者一覧と突き合わせる（棚卸し）" extra={s.checkedAt ? `前回 ${fmtDate(s.checkedAt, true)}` : undefined}>
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted">
              {s.name} の管理画面から利用者一覧を CSV で書き出して読ませると、台帳との違いを出します。メールアドレスの列は自動で探します。 CSV
              が出せないサービスは、管理画面の一覧を見ながらこのページの台帳を直してください。
            </p>
            <ReconcilePanel serviceId={s.id} />
            <ActionForm action={markServiceChecked} submitLabel="棚卸しした">
              <input type="hidden" name="id" value={s.id} />
              <span className="text-sm">台帳を直し終えたら</span>
              <input type="date" name="checkedAt" className="input w-44" defaultValue={isoDate(today)} aria-label="棚卸しした日" />
            </ActionForm>
          </div>
        </Fold>

        <Fold title="変更履歴">
          <History logs={logs} />
        </Fold>

        <Fold title="サービスの設定を変える">
          <ActionForm action={updateService} submitLabel="保存" className={`${STACK_FORM} gap-4`}>
            <input type="hidden" name="id" value={s.id} />
            <ServiceFields teams={teams} s={s} links={links} />
            <Check name="active" defaultChecked={s.active} label="使っている（解約したら外す。手順にも出なくなります）" />
          </ActionForm>
        </Fold>
      </div>
    </>
  );
}
