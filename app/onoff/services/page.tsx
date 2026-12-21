/**
 * アカウント（サービスごと）。更新が近い契約・月額の概算（会社別・空き席・固定）・サービスのカード・標準セット。
 */
import Link from "next/link";
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, ButtonLink, Input, PageHeader } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { daysUntil, monthlyCost, yen } from "@/lib/onoff/accounts";
import { fmtDate, todayJst } from "@/lib/onoff/dates";
import { loadAccountCounts } from "@/lib/onoff/queries";
import { ServicesNav } from "../_components/ServicesNav";
import { Check, CheckBadge, Fold, STACK_FORM, SectionTitle } from "../_components/ui";
import { requireOnoffPage } from "../_lib/guard";
import { deleteAccountSet, saveAccountSet } from "./actions";

export default async function OnoffServicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const showInactive = Object.hasOwn(sp, "inactive") && sp.inactive === "1";
  const S = schema.hrServices;
  const A = schema.hrAccounts;
  const P = schema.hrPeople;
  const [services, allActive, count, sets, byCompany] = await Promise.all([
    db
      .select({ s: S, teamName: schema.hrTeams.name })
      .from(S)
      .innerJoin(schema.hrTeams, eq(schema.hrTeams.id, S.teamId))
      .where(showInactive ? undefined : eq(S.active, true))
      .orderBy(desc(S.active), asc(S.sortOrder), asc(S.id)),
    db.select({ id: S.id, name: S.name }).from(S).where(eq(S.active, true)).orderBy(asc(S.sortOrder), asc(S.id)),
    loadAccountCounts(),
    db.select().from(schema.hrAccountSets).orderBy(asc(schema.hrAccountSets.sortOrder), asc(schema.hrAccountSets.name)),
    // 会社別の月額：利用中のアカウントを社員の所属会社で数える
    db
      .select({ unitPrice: S.unitPrice, company: P.company })
      .from(A)
      .innerJoin(S, eq(S.id, A.serviceId))
      .leftJoin(P, eq(P.id, A.personId))
      .where(and(eq(A.status, "ACTIVE"), eq(S.active, true), isNotNull(S.unitPrice))),
  ]);
  const today = todayJst();
  const costs = services.map(({ s }) => (s.active ? (monthlyCost(s, count(s.id, "ACTIVE")) ?? 0) : 0));
  const total = costs.reduce((a, b) => a + b, 0);
  const fixed = services.filter(({ s }) => s.active).reduce((a, { s }) => a + (s.fixedPrice ?? 0), 0);
  const companyCost = new Map<string, number>();
  for (const a of byCompany) {
    const k = a.company || "社員に紐づかない";
    companyCost.set(k, (companyCost.get(k) ?? 0) + (a.unitPrice ?? 0));
  }
  // 契約アカウント総数で払っているサービスの空き席分
  const idle = services
    .filter(({ s }) => s.active && s.unitPrice != null && s.seatLimit != null)
    .reduce((sum, { s }) => sum + Math.max(s.seatLimit! - count(s.id, "ACTIVE"), 0) * s.unitPrice!, 0);
  const upcoming = services
    .filter(({ s }) => s.active && s.renewalDate && daysUntil(s.renewalDate, today) <= 60)
    .sort((a, b) => +a.s.renewalDate! - +b.s.renewalDate!);
  const priced = services.some(({ s }) => s.unitPrice != null || s.fixedPrice != null);

  return (
    <>
      <PageHeader
        eyebrow="ACCOUNTS"
        title="アカウント"
        description="契約しているサービスと、誰がアカウントを持っているか。入社・退職の手順にチェックすると自動で増減します。"
        actions={
          <>
            <a href={withBasePath("/api/onoff/accounts/export")} className="btn btn-secondary">
              全アカウントを CSV で出力
            </a>
            <ButtonLink href="/onoff/services/import">CSV で取り込み</ButtonLink>
            <ButtonLink href="/onoff/services/new" variant="primary">
              サービスを追加
            </ButtonLink>
          </>
        }
      />
      <ServicesNav active="services" />

      {upcoming.length > 0 ? (
        <div className="card mb-4 flex flex-col gap-2">
          <strong>更新が近い契約（60日以内）</strong>
          {upcoming.map(({ s }) => {
            const left = daysUntil(s.renewalDate!, today);
            const label = `${fmtDate(s.renewalDate, true)}（${left < 0 ? `${-left} 日過ぎています` : `あと ${left} 日`}）`;
            return (
              <div key={s.id} className="flex justify-between gap-4 text-sm">
                <Link href={`/onoff/services/${s.id}`}>{s.name}</Link>
                {left <= 14 ? <Badge tone="error">{label}</Badge> : <span>{label}</span>}
              </div>
            );
          })}
        </div>
      ) : null}

      {priced ? (
        <div className="mb-4 grid grid-cols-2 gap-4">
          <div className="card">
            <div className="text-xs font-medium text-muted">月額の合計（概算）</div>
            <div className="mt-1 font-display text-2xl tabular-nums">{yen(total)}</div>
            <div className="mt-1 text-xs text-muted">単価を入れたサービスのみ。年払いは月割り</div>
          </div>
          <div className="card">
            <div className="text-xs font-medium text-muted">会社別（人数分の月額）</div>
            <div className="mt-2 flex flex-col gap-0.5 text-sm">
              {[...companyCost]
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <span>{k}</span>
                    <span className="tabular-nums">{yen(v)}</span>
                  </div>
                ))}
              {idle > 0 ? (
                <div className="flex justify-between gap-4 text-muted">
                  <span>空き席（契約しているが未使用）</span>
                  <span className="tabular-nums">{yen(idle)}</span>
                </div>
              ) : null}
              {fixed > 0 ? (
                <div className="flex justify-between gap-4 text-muted">
                  <span>人数によらない分</span>
                  <span className="tabular-nums">{yen(fixed)}</span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-4">
        {services.map(({ s, teamName }, i) => {
          const active = count(s.id, "ACTIVE");
          const stopped = count(s.id, "STOPPED");
          const used = active + stopped;
          const over = s.seatLimit != null && used > s.seatLimit;
          const left = s.renewalDate ? daysUntil(s.renewalDate, today) : null;
          return (
            <Link key={s.id} href={`/onoff/services/${s.id}`} className={`card flex flex-col gap-2 no-underline ${s.active ? "" : "opacity-60"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="muted">{teamName}</Badge>
                {!s.active ? <Badge tone="muted">使っていない</Badge> : null}
                {left != null && left <= 30 && s.active ? <Badge tone="error">更新まで {left} 日</Badge> : null}
              </div>
              <div className="font-display text-lg font-medium">{s.name}</div>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-2xl tabular-nums">{active}</span>
                <span className="text-xs text-muted">
                  件 利用中{s.seatLimit != null ? ` / 契約 ${s.seatLimit}（空き ${Math.max(s.seatLimit - used, 0)}）` : ""}
                  {stopped ? `・停止 ${stopped}` : ""}
                </span>
              </div>
              {over ? (
                <span>
                  <Badge tone="error">契約数を超えています</Badge>
                </span>
              ) : null}
              <div className="mt-auto flex items-center justify-between gap-2">
                <span className="text-xs text-muted">
                  {[costs[i] ? `月 ${yen(costs[i])}` : "", s.renewalDate ? `更新 ${fmtDate(s.renewalDate, true)}` : "", s.companies.length ? `${s.companies.join("・")}のみ` : ""]
                    .filter(Boolean)
                    .join(" / ")}
                </span>
                {s.active ? <CheckBadge s={s} today={today} /> : null}
              </div>
            </Link>
          );
        })}
      </div>
      <p className="mt-6 text-sm">
        <Link href={showInactive ? "/onoff/services" : "/onoff/services?inactive=1"}>
          {showInactive ? "使っていないサービスを隠す" : "使っていない（解約した）サービスも表示"}
        </Link>
      </p>

      <section className="mt-10 flex flex-col gap-3">
        <SectionTitle>
          標準セット<span className="ml-2 text-sm font-normal text-muted">入社登録で「作るアカウント」をまとめて選ぶためのもの（部署ごとなど）</span>
        </SectionTitle>
        {sets.map((st) => (
          <Fold key={st.id} title={st.name} extra={st.serviceIds.map((id) => allActive.find((s) => s.id === id)?.name).filter(Boolean).join("・")}>
            <ActionForm action={saveAccountSet} submitLabel="保存" className={`${STACK_FORM} gap-4`}>
              <input type="hidden" name="id" value={st.id} />
              <SetFields name={st.name} serviceIds={st.serviceIds} services={allActive} />
            </ActionForm>
            <div className="mt-3">
              <ActionForm action={deleteAccountSet} submitLabel="このセットを削除" submitVariant="danger" confirmMessage={`「${st.name}」を削除しますか？`}>
                <input type="hidden" name="id" value={st.id} />
              </ActionForm>
            </div>
          </Fold>
        ))}
        <Fold title="セットを追加">
          <ActionForm action={saveAccountSet} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
            <SetFields name="" serviceIds={[]} services={allActive} />
          </ActionForm>
        </Fold>
      </section>
    </>
  );
}

function SetFields({ name, serviceIds, services }: { name: string; serviceIds: number[]; services: { id: number; name: string }[] }) {
  return (
    <>
      <Input label="セットの名前" name="name" defaultValue={name} placeholder="例: メビウス CRM 正社員" required />
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {services.map((s) => (
          <Check key={s.id} name="serviceIds" value={String(s.id)} defaultChecked={serviceIds.includes(s.id)} label={s.name} />
        ))}
      </div>
    </>
  );
}
