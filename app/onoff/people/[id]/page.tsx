/**
 * 社員 1 人（hr_people）。持っているアカウント（その場で編集）・貸与物（返却された）・アカウントの追加・変更履歴・削除済み。
 * 入社・退職の手続き（案件）は一覧だけ出す（画面は「入社・退職者」）。在籍中なら「退職の手続きを始める」（/onoff/cases/new?kind=LEAVE&person=<id>）。
 * 職制ハブのメンバーにひも付いていれば、その人の雇用区分（社員・アルバイト・派遣・業務委託）を出して記録・取り消しできる（EmploymentEditor。雇用区分を直すのはここだけ）。
 * ひも付いた社員の名前・メールはメンバーが持ち主なので、編集欄には出すだけ（PersonFields の linked）。
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, ButtonLink, Card, EmptyState, Input, PageHeader, Select } from "@/components/ui";
import { ACCOUNT_STATUS, attrSummary, attrsOf, serviceFields } from "@/lib/onoff/accounts";
import { assetLabel, isHeldStatus } from "@/lib/onoff/assets";
import { caseBaseLabel, fmtDate } from "@/lib/onoff/dates";
import { loadAuditLogs } from "@/lib/onoff/queries";
import { todayIso } from "@/lib/dates";
import { loadEmploymentRows } from "@/lib/members/employment";
import { employmentOn, isNonEmployee } from "@/lib/pl/wage";
import { staffPayOn } from "@/lib/pl/staff-pay";
import type { EmploymentChangeIn } from "@/lib/pl/wage";

/** 今の社員以外の期間が始まった日（記録を古い順に見て、社員から社員以外に変わった最後の日）。今が社員なら today。 */
function nonEmployeeSince(rows: readonly EmploymentChangeIn[], today: string): string {
  let since: string | null = null;
  for (const r of [...rows].filter((x) => x.effectiveOn <= today).sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn))) {
    if (r.category === "employee") since = null;
    else since ??= r.effectiveOn;
  }
  return since ?? today;
}
import { EmploymentEditor } from "../../../admin/tabs/EmploymentEditor";
import { StaffPayEditor } from "../../../admin/tabs/StaffPayEditor";
import { AccountFields } from "../../_components/AccountFields";
import { PersonFields, type LinkedMemberView } from "../../_components/PersonFields";
import { can } from "@/lib/authz";
import { BackLink, Fold, History, SectionTitle, STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { returnAsset } from "../../assets/actions";
import { createAccount, updateAccount } from "../../services/actions";
import { updatePerson } from "../actions";
import { loadLinkableMembers } from "../hub-link";

export default async function OnoffPersonPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireOnoffPage();
  const { id: raw } = await params;
  const sp = await searchParams;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const id = Number(raw);
  const P = schema.hrPeople;
  const A = schema.hrAccounts;
  const S = schema.hrServices;
  const [p] = await db.select().from(P).where(eq(P.id, id));
  if (!p) notFound();
  const [accounts, assets, cases, services, logs] = await Promise.all([
    db.select({ a: A, service: S }).from(A).innerJoin(S, eq(S.id, A.serviceId)).where(eq(A.personId, id)).orderBy(asc(A.status), asc(S.sortOrder), asc(A.id)),
    db.select().from(schema.hrAssets).where(eq(schema.hrAssets.personId, id)).orderBy(asc(schema.hrAssets.category), asc(schema.hrAssets.assetNo)),
    db.select().from(schema.hrCases).where(eq(schema.hrCases.personId, id)).orderBy(desc(schema.hrCases.createdAt)),
    db.select().from(S).where(eq(S.active, true)).orderBy(asc(S.sortOrder), asc(S.id)),
    loadAuditLogs({ personId: id }),
  ]);
  const hubMembers = await loadLinkableMembers(db, p.memberId);
  const linkedMember = hubMembers.find((m) => m.id === p.memberId) ?? null;
  const linked: LinkedMemberView | null = linkedMember ? { ...linkedMember, canEditMember: can(actor, "master.edit", null) } : null;
  const employmentRows = p.memberId !== null ? ((await loadEmploymentRows([p.memberId])).get(p.memberId) ?? []) : null;
  // 社員以外の人の時給・月額（主な職制の PL の社員以外の人件費に自動で入る）
  const staffPayRows =
    p.memberId !== null
      ? await db
          .select({ id: schema.staffPays.id, effectiveOn: schema.staffPays.effectiveOn, basis: schema.staffPays.basis, amount: schema.staffPays.amount, note: schema.staffPays.note })
          .from(schema.staffPays)
          .where(eq(schema.staffPays.memberId, p.memberId))
          .orderBy(desc(schema.staffPays.effectiveOn))
      : [];
  const today = todayIso();
  const live = accounts.filter((r) => r.a.status !== "DELETED");
  const gone = accounts.filter((r) => r.a.status === "DELETED");
  const held = new Set(live.map((r) => r.a.serviceId));
  // 作るアカウントの「作る」から（?add=<サービス id>）：アカウントの追加を開いて、そのサービスを選んでおく
  const addRaw = typeof sp.add === "string" && /^\d{1,9}$/.test(sp.add) ? Number(sp.add) : null;
  const addServiceId = addRaw !== null && services.some((s) => s.id === addRaw) ? addRaw : null;

  return (
    <>
      <BackLink>
        <Link href="/onoff/people">← 社員</Link>
      </BackLink>
      <PageHeader
        eyebrow={p.status === "LEFT" ? "退職" : "在籍"}
        title={p.name}
        description={[p.nameKana, [p.company, p.department, p.employment].filter(Boolean).join("・"), p.email].filter(Boolean).join("　")}
        actions={
          p.status === "LEFT" ? (
            live.length > 0 ? (
              <Badge tone="error">削除されていないアカウント {live.length}</Badge>
            ) : undefined
          ) : (
            <ButtonLink href={`/onoff/cases/new?kind=LEAVE&person=${p.id}`}>退職の手続きを始める</ButtonLink>
          )
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-6">
        <div className="flex flex-col gap-6">
          <section>
            <SectionTitle count={live.length}>持っているアカウント</SectionTitle>
            {live.length === 0 ? (
              <EmptyState title="ありません。" />
            ) : (
              <ul className="flex flex-col gap-2">
                {live.map(({ a, service }) => {
                  const fields = serviceFields(service);
                  const attrs = attrsOf(a);
                  const summary = attrSummary(fields, attrs);
                  return (
                    <li key={a.id}>
                      <Fold
                        title={service.name}
                        extra={
                          <>
                            {[a.loginId, summary, a.note].filter(Boolean).join("　")}
                            <span className="ml-2">{ACCOUNT_STATUS[a.status]}</span>
                          </>
                        }
                      >
                        <p className="mb-3 text-sm">
                          <Link href={`/onoff/services/${a.serviceId}`}>{service.name} の一覧</Link>
                        </p>
                        <ActionForm action={updateAccount} submitLabel="保存" className={`${STACK_FORM} gap-4`}>
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="personId" value={p.id} />
                          <AccountFields fields={fields} a={{ ...a, attrs }} personFixed />
                        </ActionForm>
                      </Fold>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section>
            <SectionTitle count={assets.length} actions={<Link href="/onoff/assets" className="text-sm">貸与物の一覧</Link>}>
              貸与物
            </SectionTitle>
            {assets.length === 0 ? (
              <EmptyState title="ありません。" description="貸すときは貸与物のページで利用者にこの人を選んでください。" />
            ) : (
              <ul className="flex flex-col gap-2">
                {assets.map((a) => (
                  <li key={a.id} className="card flex items-center justify-between gap-4 !py-3">
                    <span className="flex flex-col">
                      <Link href={`/onoff/assets/${a.id}`} className="font-medium">
                        {a.category}　{assetLabel(a)}
                      </Link>
                      <span className="text-xs text-muted">{[a.assetNo && a.name, a.phone].filter(Boolean).join("　")}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="text-sm">{a.status}</span>
                      {isHeldStatus(a.status) ? (
                        <ActionForm action={returnAsset} submitLabel="返却された" submitVariant="secondary">
                          <input type="hidden" name="id" value={a.id} />
                        </ActionForm>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div id="add-account" className="scroll-mt-24">
            <Fold title="アカウントを追加" open={addServiceId !== null}>
              <ActionForm action={createAccount} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
                <input type="hidden" name="personId" value={p.id} />
                <div className="grid grid-cols-3 gap-4">
                  <Select
                    label="サービス"
                    name="serviceId"
                    required
                    defaultValue={addServiceId ?? ""}
                    options={[
                      { value: "", label: "選んでください", disabled: true },
                      ...services.map((s) => ({ value: s.id, label: `${s.name}${held.has(s.id) ? "（持っている）" : ""}` })),
                    ]}
                  />
                  <Input label="メール / ID" name="loginId" placeholder="空欄なら社員のアドレス" />
                  <Input label="開始日" name="startedAt" type="date" />
                </div>
                <p className="text-xs text-muted">権限などサービスごとの項目は、追加したあとに開いて入れてください。</p>
              </ActionForm>
            </Fold>
          </div>

          <Fold title="変更履歴">
            <History logs={logs} />
          </Fold>

          {gone.length > 0 ? (
            <section>
              <SectionTitle count={gone.length}>削除済み</SectionTitle>
              <ul className="flex flex-col gap-1 text-sm text-muted">
                {gone.map(({ a, service }) => (
                  <li key={a.id} className="flex justify-between gap-4 rounded-[var(--r-sm)] bg-[var(--color-bg)] px-3 py-2">
                    <span>
                      {service.name}
                      {a.loginId ? <span className="ml-2 text-xs">{a.loginId}</span> : null}
                    </span>
                    <span>{a.endedAt ? `${fmtDate(a.endedAt, true)} 削除` : "削除済み"}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <aside className="flex flex-col gap-4">
          {cases.length > 0 ? (
            <Card title="入社・退職の手続き">
              <ul className="flex flex-col gap-1 text-sm">
                {cases.map((c) => (
                  <li key={c.id}>
                    <Link href={`/onoff/cases/${c.id}`}>
                      {c.kind === "JOIN" ? "入社" : "退職"}（{caseBaseLabel(c)}）
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {p.memberId !== null && employmentRows !== null ? (
            <Card title="職制ハブの雇用区分">
              <EmploymentEditor memberId={p.memberId} rows={employmentRows} current={employmentOn(employmentRows, today)} today={today} />
            </Card>
          ) : null}
          {/* 今が社員以外か、記録があるときだけ（社員だけの人には出さない） */}
          {p.memberId !== null && employmentRows !== null && (isNonEmployee(employmentOn(employmentRows, today)) || staffPayRows.length > 0) ? (
            <Card title="社員以外の時給・月額">
              <StaffPayEditor
                memberId={p.memberId}
                rows={staffPayRows}
                current={staffPayOn(staffPayRows, today)}
                defaultEffectiveOn={staffPayRows.length > 0 ? today : nonEmployeeSince(employmentRows, today)}
              />
            </Card>
          ) : null}
          <Fold title="社員情報を編集">
            <ActionForm action={updatePerson} submitLabel="保存" className={`${STACK_FORM} gap-4 [&_.grid]:grid-cols-1`}>
              <input type="hidden" name="id" value={p.id} />
              <PersonFields p={p} hubMembers={hubMembers} linked={linked} />
            </ActionForm>
          </Fold>
          {p.note ? <div className="card text-sm">{p.note}</div> : null}
        </aside>
      </div>
    </>
  );
}
