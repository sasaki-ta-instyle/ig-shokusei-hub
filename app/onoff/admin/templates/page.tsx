/**
 * 手順ひな形（管理者だけ。ig-onoff の /admin/templates）。入社・退職を登録したときに並ぶ手順の元。
 * サービスに紐づく手順（アカウントの作成・削除）はサービスのページから作られる。ここでは文言・期日・対象などを直せる。
 */
import Link from "next/link";
import { and, asc, count, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrCaseKind } from "@/db/schema";
import { ActionForm, Badge, EmptyState, PageHeader, Tabs } from "@/components/ui";
import { conditionLabel } from "@/lib/onoff/cases";
import { TEMPLATE_INPUT_KEYS } from "@/lib/onoff/options";
import { offsetLabel } from "@/lib/onoff/schedule";
import { Fold, STACK_FORM } from "../../_components/ui";
import { requireOnoffAdminPage } from "../../_lib/guard";
import { createTemplate, setTemplateActive, updateTemplate } from "../actions";
import { TemplateFields } from "./TemplateFields";

const ANCHOR_RANK = { NONE: 0, JOIN_DATE: 1, LAST_DAY: 1, LEAVE_DATE: 2 } as const;

export default async function OnoffTemplatesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOnoffAdminPage();
  const sp = await searchParams;
  const kind: HrCaseKind = sp.kind === "LEAVE" ? "LEAVE" : "JOIN";
  const teamKey = typeof sp.team === "string" ? sp.team : null;
  const showInactive = sp.inactive === "1";
  const TT = schema.hrTaskTemplates;
  const teams = await db.select().from(schema.hrTeams).orderBy(asc(schema.hrTeams.sortOrder), asc(schema.hrTeams.id));
  const team = teamKey ? teams.find((t) => t.key === teamKey) : undefined;
  const [rows, [inactive], services] = await Promise.all([
    db
      .select()
      .from(TT)
      .where(and(eq(TT.kind, kind), showInactive ? undefined : eq(TT.active, true), team ? eq(TT.teamId, team.id) : undefined)),
    db.select({ n: count() }).from(TT).where(and(eq(TT.kind, kind), eq(TT.active, false))),
    db.select({ id: schema.hrServices.id, name: schema.hrServices.name }).from(schema.hrServices),
  ]);
  rows.sort((a, b) => ANCHOR_RANK[a.anchor] - ANCHOR_RANK[b.anchor] || a.offsetDays - b.offsetDays || a.sortOrder - b.sortOrder || a.id - b.id);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const serviceName = new Map(services.map((s) => [s.id, s.name]));

  const q = (p: Record<string, string | null>) => {
    const s = new URLSearchParams();
    const next = { kind: kind === "LEAVE" ? "LEAVE" : null, team: teamKey, inactive: showInactive ? "1" : null, ...p };
    for (const [k, x] of Object.entries(next)) if (x) s.set(k, x);
    const str = s.toString();
    return `/onoff/admin/templates${str ? `?${str}` : ""}`;
  };

  return (
    <>
      <PageHeader eyebrow="TEMPLATES" title="手順ひな形" description="入社・退職を登録したときに並ぶ手順の元です。直した内容は、これから登録する人から反映されます。" />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <Tabs
          ariaLabel="種別"
          active={kind}
          items={[
            { key: "JOIN", label: "入社", href: q({ kind: null }) },
            { key: "LEAVE", label: "退職", href: q({ kind: "LEAVE" }) },
          ]}
        />
        <Tabs ariaLabel="担当区分" active={teamKey ?? "all"} items={[{ key: "all", label: "全部", href: q({ team: null }) }, ...teams.map((t) => ({ key: t.key, label: t.name, href: q({ team: t.key }) }))]} />
      </div>
      <p className="mb-4 text-sm">
        <Link href={q({ inactive: showInactive ? null : "1" })}>{showInactive ? "使っていない手順を隠す" : `使っていない手順（${inactive.n}件）も表示`}</Link>
      </p>

      {teams.length === 0 ? <EmptyState title="担当区分がありません。先に「担当者」で担当区分を作ってください。" /> : null}

      <div className="flex flex-col gap-2">
        {rows.map((t, i) => {
          const head = i === 0 || rows[i - 1].timing !== t.timing ? t.timing : null;
          const cond = conditionLabel(t);
          return (
            <div key={t.id} className="flex flex-col gap-2">
              {head ? <h4 className="mt-4">{head}</h4> : null}
              <details className={`rounded-[var(--r)] bg-surface px-4 py-3 ${t.active ? "" : "opacity-60"}`}>
                <summary className="flex cursor-pointer flex-col gap-1">
                  <span className="font-medium">{t.title}</span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <Badge tone="muted">{teamName.get(t.teamId) ?? ""}</Badge>
                    {t.category ? <span>{t.category}</span> : null}
                    <span>{offsetLabel(t)}</span>
                    {cond ? <span>{cond}</span> : null}
                    {t.inputKey && Object.hasOwn(TEMPLATE_INPUT_KEYS, t.inputKey) ? <span>{TEMPLATE_INPUT_KEYS[t.inputKey as keyof typeof TEMPLATE_INPUT_KEYS]}</span> : null}
                    {t.serviceId ? <span>{serviceName.get(t.serviceId) ?? ""}の{t.serviceAction === "DELETE" ? "削除" : "作成"}</span> : null}
                    {!t.active ? <span>使っていない</span> : null}
                  </span>
                </summary>
                <div className="mt-4 flex flex-col gap-4">
                  <ActionForm action={updateTemplate} submitLabel="保存" className={`${STACK_FORM} gap-4`}>
                    <input type="hidden" name="id" value={t.id} />
                    <TemplateFields teams={teams} t={t} kind={kind} />
                  </ActionForm>
                  <ActionForm action={setTemplateActive} submitLabel={t.active ? "使わない手順にする（進行中の人からは消えません）" : "また使う"} submitVariant="secondary">
                    <input type="hidden" name="id" value={t.id} />
                    <input type="hidden" name="active" value={t.active ? "0" : "1"} />
                  </ActionForm>
                </div>
              </details>
            </div>
          );
        })}
      </div>

      {teams.length > 0 ? (
        <div className="mt-8">
          <Fold title={`${kind === "JOIN" ? "入社" : "退職"}の手順を追加`}>
            <ActionForm action={createTemplate} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
              <input type="hidden" name="kind" value={kind} />
              <TemplateFields teams={teams} kind={kind} />
            </ActionForm>
          </Fold>
        </div>
      ) : null}
    </>
  );
}
