/**
 * 組織図（/org。spec「組織図」）。スプレッドシート「組織図」の写しを職制ハブのデザインで見せるだけのページ。
 * 写しは管理者が 管理 → 組織図 の「スプレッドシートから読み直す」で入れ替える（lib/org/sync.ts）。ここからは何も書かない。
 * 権限は org.view（ログインしている社員は全員。オーナーも）。読み込みの警告は管理者（master.edit）にだけ出す。
 * 在籍メンバーに結びついた人は、人のページを見られる人（talent.viewBasic）にだけリンクで出す。メモはマウスを乗せる / フォーカスで出す。
 */
import "./org.css";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/ui";
import { assertCan, can, type Actor } from "@/lib/authz";
import { requireActorPage } from "@/lib/session";
import { formatDateTime } from "@/lib/format";
import { loadPageHandles } from "@/lib/talent/queries";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { loadOrgChart } from "@/lib/org/sync";
import { orgColorClass } from "@/lib/org/colors";
import type { OrgPerson } from "@/lib/org/chart";
import { OrgPersonName, type OrgPersonView } from "./_components/OrgPersonName";
import { OrgTreeFrame } from "./_components/OrgTreeFrame";

export const metadata: Metadata = { title: "組織図 | 職制ハブ", openGraph: { title: "組織図 | 職制ハブ" } };

/** 結びついた在籍メンバーで、人のページがあり、見る権限がある人だけ href。 */
async function personLinker(actor: Actor) {
  const [refs, handles] = await Promise.all([loadMemberRefs(), loadPageHandles()]);
  const refOf = new Map(refs.filter((r) => !r.archived).map((r) => [r.id, r.ref] as const));
  return (p: OrgPerson): OrgPersonView => {
    const ref = p.memberId == null ? undefined : refOf.get(p.memberId);
    const handle = p.memberId == null ? undefined : handles.get(p.memberId);
    const href = ref && handle && can(actor, "talent.viewBasic", ref) ? `/${handle}` : null;
    return { name: p.displayName, suffix: p.suffix, isLeader: p.isLeader, note: p.note, href };
  };
}

export default async function OrgPage() {
  const actor = await requireActorPage();
  assertCan(actor, "org.view", null);
  const isManager = can(actor, "master.edit", null);
  const org = await loadOrgChart();
  const chart = org?.chart ?? null;

  return (
    <div className="org-page">
      <PageHeader
        eyebrow="ORGANIZATION"
        title="組織図"
        description="グループのいちばん上から部門・職制・人までを、線でつないだ組織図です。名前にマウスを乗せると（キーボードでは選ぶと）担当が出ます。"
      />

      {org ? <SyncStatus org={org} isManager={isManager} /> : null}

      {!chart ? (
        <EmptyState
          title="組織図はまだありません"
          description={isManager ? "管理 → 組織図 でスプレッドシートを設定して読み込むと、ここに出ます。" : "準備ができるとここに出ます。"}
        />
      ) : (
        <OrgChartView chart={chart} toView={await personLinker(actor)} />
      )}
    </div>
  );
}

function SyncStatus({ org, isManager }: { org: NonNullable<Awaited<ReturnType<typeof loadOrgChart>>>; isManager: boolean }) {
  return (
    <div className="mb-8 flex flex-col gap-2">
      {org.ok === false && isManager ? (
        <p className="notice notice-error">
          最後の読み込みに失敗しました（{formatDateTime(org.syncedAt)}）。
          {org.lastOkAt ? `表示しているのは ${formatDateTime(org.lastOkAt)} に読み込んだ内容です。` : "まだ一度も読み込めていません。"}
          {org.error ? <span className="mt-1 block text-xs">{org.error}</span> : null}
        </p>
      ) : null}
      {org.lastOkAt ? (
        <p className="text-sm text-muted">
          {formatDateTime(org.lastOkAt)} 時点の組織図{org.sheetTitle ? `（${org.sheetTitle}）` : ""}
        </p>
      ) : null}
      {isManager && org.warnings.length > 0 ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">読み込みの注意（{org.warnings.length} 件）</summary>
          <div className="mt-2 flex flex-col gap-2 rounded-[var(--r-sm)] bg-surface p-4">
            <ul className="list-disc pl-5">
              {org.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
            <p>
              <Link href="/admin?tab=org">管理 → 組織図</Link> から読み直せます。
            </p>
          </div>
        </details>
      ) : null}
    </div>
  );
}

function OrgChartView({
  chart,
  toView,
}: {
  chart: NonNullable<NonNullable<Awaited<ReturnType<typeof loadOrgChart>>>["chart"]>;
  toView: (p: OrgPerson) => OrgPersonView;
}) {
  const hasExtras = chart.divisions.some((d) => d.clients.length > 0 || d.units.some((u) => u.services.length > 0));
  return (
    <OrgTreeFrame hasExtras={hasExtras}>
      {/* いちばん上 → 部門 → 職制 を ul/li の入れ子で組み、つなぐ線は org.css の疑似要素で描く */}
      <ul className="org-lv org-lv-root">
        <li className="org-node">
          <section className="org-top" aria-label={chart.top.label}>
            <div className="eyebrow org-top-label">{chart.top.label}</div>
            <div className="org-top-people">
              {chart.top.people.map((p, i) => (
                <OrgPersonName key={i} person={toView(p)} />
              ))}
            </div>
          </section>

          <ul className="org-lv">
            {chart.divisions.map((d, di) => (
              <li key={`${di}-${d.name}`} className={`org-node org-node-division ${orgColorClass(d.color)}`}>
                <section className="org-division" aria-labelledby={`org-d-${di}`}>
                  <h3 id={`org-d-${di}`} className="org-division-head org-band">
                    {d.name}
                  </h3>
                  {d.clients.length > 0 ? (
                    <div className="org-extras">
                      <div className="eyebrow">
                        クライアント <span className="num">{d.clients.length}</span>
                      </div>
                      <ul className="org-tags">
                        {d.clients.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>

                <ul className="org-lv org-lv-unit">
                  {d.units.map((u, ui) => (
                    <li key={`${ui}-${u.label}`} className="org-node">
                      <section className="org-unit" aria-label={`${d.name} ${u.label}`}>
                        <h4 className="org-unit-head">
                          <span className="org-dot" aria-hidden />
                          {u.label}
                        </h4>
                        {u.services.length > 0 ? (
                          <div className="org-extras">
                            <div className="eyebrow">サービス</div>
                            <ul className="org-tags">
                              {u.services.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {u.people.length > 0 ? (
                          <ul className="org-people" aria-label="メンバー">
                            {u.people.map((p, i) => (
                              <li key={i}>
                                <OrgPersonName person={toView(p)} />
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="org-people text-muted">—</p>
                        )}
                      </section>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </li>
      </ul>
    </OrgTreeFrame>
  );
}
