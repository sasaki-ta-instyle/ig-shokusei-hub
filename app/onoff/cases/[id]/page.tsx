/**
 * 入社・退職 1 件（ig-onoff の /cases/[id]）。手順を担当区分の区別なく時系列で並べ、チェック・担当者・期日・メモをその場で直す。
 * 横に：現場フォームから取り込んだ印・その人のアカウント（入社は作成済み、退職は削除が必要なもの）・貸与物（退職は返却）・
 * 入力する情報（会社アドレス・Dialpad・PC 管理番号）・Jinjer 登録項目・基本情報の編集。
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, Card, EmptyState, Input, PageHeader, Select, Tabs, Textarea } from "@/components/ui";
import { HELD_STATUSES, assetLabel } from "@/lib/onoff/assets";
import { loadCreatableServices } from "@/lib/onoff/case-queries";
import { CASE_KIND, CASE_STATUS, caseProgress, sortCaseTasks } from "@/lib/onoff/cases";
import { caseBaseLabel, fmtDate, isoDate, todayJst } from "@/lib/onoff/dates";
import { INPUT_KEYS, JINJER_FIELDS, isHubKey, type InputKey } from "@/lib/onoff/options";
import { companyPhone } from "@/lib/onoff/cr-sheet";
import { attachHubMembers, loadHubOptions, loadOnoffMembers, loadTasks } from "@/lib/onoff/task-queries";
import { toTaskView, type TaskView } from "@/lib/onoff/task-view";
import { CaseForm } from "../../_components/CaseForm";
import { TaskRow } from "../../_components/TaskRow";
import { Bar, BackLink, Fold, History, STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { returnAsset } from "../../assets/actions";
import { addAdhocTask, addServiceTaskToCase, setCaseStatus, updateCase, updateCaseInputs, updateJinjer } from "../actions";
import { loadCaseShokusei } from "../_lib/case-shokusei";

type SP = Record<string, string | string[] | undefined>;
const INPUT_KEY_LIST = Object.keys(INPUT_KEYS) as InputKey[];

export default async function OnoffCasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  await requireOnoffPage();
  const { id: raw } = await params;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const id = Number(raw);
  const sp = await searchParams;
  const C = schema.hrCases;
  const T = schema.hrCaseTasks;
  const A = schema.hrAccounts;
  const S = schema.hrServices;
  const L = schema.hrAuditLogs;
  const [c] = await db.select().from(C).where(eq(C.id, id));
  if (!c) notFound();

  const [rows, teams, members, services, accounts, assets, intakeIds] = await Promise.all([
    loadTasks(eq(T.caseId, id)).then((r) => attachHubMembers(r)),
    db.select().from(schema.hrTeams).orderBy(asc(schema.hrTeams.sortOrder), asc(schema.hrTeams.id)),
    loadOnoffMembers(),
    c.kind === "JOIN" ? loadCreatableServices() : Promise.resolve([]),
    c.personId
      ? db
          .select({ id: A.id, serviceId: A.serviceId, loginId: A.loginId, serviceName: S.name })
          .from(A)
          .innerJoin(S, eq(S.id, A.serviceId))
          .where(and(eq(A.personId, c.personId), ne(A.status, "DELETED")))
          .orderBy(asc(S.sortOrder), asc(S.id))
      : Promise.resolve([]),
    c.personId
      ? db
          .select()
          .from(schema.hrAssets)
          .where(and(eq(schema.hrAssets.personId, c.personId), inArray(schema.hrAssets.status, [...HELD_STATUSES])))
          .orderBy(asc(schema.hrAssets.category), asc(schema.hrAssets.assetNo))
      : Promise.resolve([]),
    db.select({ id: schema.hrIntakeSubmissions.id }).from(schema.hrIntakeSubmissions).where(eq(schema.hrIntakeSubmissions.caseId, id)),
  ]);
  const taskIds = rows.map((r) => r.t.id);
  const logs = await db
    .select()
    .from(L)
    .where(
      or(
        and(eq(L.entity, "case"), eq(L.entityId, id)),
        taskIds.length ? and(eq(L.entity, "task"), inArray(L.entityId, taskIds)) : undefined,
        intakeIds.length ? and(eq(L.entity, "intake"), inArray(L.entityId, intakeIds.map((x) => x.id))) : undefined,
      ),
    )
    .orderBy(desc(L.at), desc(L.id))
    .limit(30);

  const hubOptions = rows.some((r) => isHubKey(r.t.inputKey)) ? await loadHubOptions() : undefined;
  // 職制：メンバーにひも付いていればメンバーの主な職制、いなければ入社のとき選んだ職制（hr_cases.shokusei_id）
  const caseShokusei = c.kind === "JOIN" ? await loadCaseShokusei(c) : null;
  const today = todayJst();
  const tasks = sortCaseTasks(rows.map((r) => ({ ...r, id: r.t.id, anchor: r.t.anchor, dueDate: r.t.dueDate, sortOrder: r.t.sortOrder })));
  const plannedServices = new Set(rows.filter((r) => r.t.serviceAction === "CREATE").map((r) => r.t.serviceId));
  const teamKey = typeof sp.team === "string" ? sp.team : null;
  const hideDone = sp.hide === "done";
  const teamOf = new Map(teams.map((t) => [t.id, t]));
  const visible = tasks.filter((r) => (!teamKey || teamOf.get(r.t.teamId)?.key === teamKey) && (!hideDone || r.t.status === "TODO"));
  const groups: { label: string; due: string; items: TaskView[] }[] = [];
  for (const r of visible) {
    const label = r.t.timing;
    const due = r.t.dueDate ? fmtDate(r.t.dueDate) : "";
    const last = groups[groups.length - 1];
    const view = toTaskView(r, today);
    if (last && last.label === label && last.due === due) last.items.push(view);
    else groups.push({ label, due, items: [view] });
  }
  const byTeam = teams
    .map((tm) => {
      const live = rows.filter((r) => r.t.teamId === tm.id && r.t.status !== "NA");
      return { team: tm, total: live.length, done: live.filter((r) => r.t.status === "DONE").length };
    })
    .filter((x) => x.total);
  const progress = caseProgress(rows.map((r) => r.t), today);

  const q = (p: { team?: string | null; hide?: string | null }) => {
    const s = new URLSearchParams();
    const next = { team: teamKey, hide: hideDone ? "done" : null, ...p };
    for (const [k, x] of Object.entries(next)) if (x) s.set(k, x);
    const str = s.toString();
    return `/onoff/cases/${c.id}${str ? `?${str}` : ""}`;
  };
  const jinjer = c.jinjer && typeof c.jinjer === "object" && !Array.isArray(c.jinjer) ? (c.jinjer as Record<string, unknown>) : {};
  const jv = (k: string) => (Object.hasOwn(jinjer, k) && typeof jinjer[k] === "string" ? (jinjer[k] as string) : "");
  const phone = companyPhone(c.company);
  const statusButton = (status: "ACTIVE" | "DONE" | "CANCELED", label: string, variant: "secondary" | "danger" = "secondary") => (
    <ActionForm action={setCaseStatus} submitLabel={label} submitVariant={variant}>
      <input type="hidden" name="id" value={c.id} />
      <input type="hidden" name="status" value={status} />
    </ActionForm>
  );

  return (
    <>
      <BackLink>
        <Link href="/onoff/cases">← 入社・退職者</Link>
      </BackLink>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge tone={c.kind === "JOIN" ? "info" : "warning"}>{CASE_KIND[c.kind]}</Badge>
        {c.status !== "ACTIVE" ? <Badge tone="muted">{CASE_STATUS[c.status]}</Badge> : null}
        {progress.overdue > 0 ? <Badge tone="error">期限切れ {progress.overdue}</Badge> : null}
      </div>
      <PageHeader
        title={c.nameKana ? `${c.name}（${c.nameKana}）` : c.name}
        description={`${[
          c.company,
          c.department,
          c.employment,
          caseShokusei?.label ? `職制 ${caseShokusei.label}` : null,
          c.color ? `カラー ${c.color}` : null,
        ]
          .filter(Boolean)
          .join("・")}　${caseBaseLabel(c)}`}
        actions={
          c.status === "ACTIVE" ? (
            <>
              {statusButton("DONE", "すべて完了にする")}
              {statusButton("CANCELED", "中止（内定辞退など）", "danger")}
            </>
          ) : (
            statusButton("ACTIVE", "進行中に戻す")
          )
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-6">
        <div className="flex flex-col gap-6">
          <Card>
            <div className="mb-3 flex items-center justify-between gap-4">
              <strong>進み具合</strong>
              <span className="text-sm text-muted tabular-nums">
                {progress.done} / {progress.total} 完了
              </span>
            </div>
            <div className="flex flex-col gap-2">
              {byTeam.map((x) => (
                <div key={x.team.id} className="grid grid-cols-[80px_minmax(0,1fr)_56px] items-center gap-3 text-sm">
                  <span>{x.team.name}</span>
                  <Bar pct={(x.done / x.total) * 100} />
                  <span className="text-right tabular-nums">
                    {x.done}/{x.total}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <Tabs
              ariaLabel="担当区分"
              active={teamKey ?? "all"}
              items={[{ key: "all", label: "全部", href: q({ team: null }) }, ...byTeam.map((x) => ({ key: x.team.key, label: x.team.name, href: q({ team: x.team.key }) }))]}
            />
            <Link href={q({ hide: hideDone ? null : "done" })} className="btn btn-sm btn-ghost">
              {hideDone ? "完了・対象外も表示" : "未完了だけ表示"}
            </Link>
          </div>

          {groups.length === 0 ? (
            <EmptyState title="表示する手順はありません。" />
          ) : (
            groups.map((g, i) => (
              <section key={i} className="flex flex-col gap-2">
                <h4 className="flex items-baseline gap-3">
                  {g.label}
                  {g.due ? <span className="text-sm font-normal text-muted tabular-nums">{g.due}</span> : null}
                </h4>
                <ul className="flex flex-col gap-2">
                  {g.items.map((t) => (
                    <TaskRow key={t.id} t={t} members={members} hubOptions={hubOptions} />
                  ))}
                </ul>
              </section>
            ))
          )}

          {c.kind === "JOIN" ? (
            <Fold title="作るアカウントを追加">
              <ActionForm action={addServiceTaskToCase} submitLabel="手順を足す" className={`${STACK_FORM} gap-4`}>
                <input type="hidden" name="id" value={c.id} />
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {services.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="serviceIds" value={s.id} disabled={plannedServices.has(s.id)} /> {s.name}
                      {plannedServices.has(s.id) ? "（手順あり）" : ""}
                    </label>
                  ))}
                </div>
              </ActionForm>
            </Fold>
          ) : null}

          <Fold title="変更履歴">
            <History logs={logs} />
          </Fold>

          <Fold title="この人だけの手順を追加">
            <ActionForm action={addAdhocTask} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
              <input type="hidden" name="caseId" value={c.id} />
              <Input label="やること" id="adhoc-title" name="title" required />
              <div className="grid grid-cols-3 gap-4">
                <Select
                  label="担当区分"
                  id="adhoc-team"
                  name="teamId"
                  required
                  defaultValue=""
                  options={[{ value: "", label: "選んでください", disabled: true }, ...teams.map((t) => ({ value: t.id, label: t.name }))]}
                />
                <Select label="担当者" id="adhoc-assignee" name="assigneeId" defaultValue="" options={[{ value: "", label: "区分の既定担当者" }, ...members.map((m) => ({ value: m.id, label: m.name }))]} />
                <Input label="期日" id="adhoc-due" name="dueDate" type="date" />
              </div>
            </ActionForm>
          </Fold>
        </div>

        <aside className="flex flex-col gap-4">
          {c.intakeBy ? (
            <Card title="現場の入社情報から取り込み">
              <p className="text-sm">
                {c.intakeBy} さんが入力
                {c.intakeNote ? (
                  <>
                    <br />
                    連絡事項：{c.intakeNote}
                  </>
                ) : null}
              </p>
            </Card>
          ) : null}
          {c.personId ? (
            <Card title={c.kind === "LEAVE" ? "削除が必要なアカウント" : "作成済みのアカウント"} actions={<Link href={`/onoff/people/${c.personId}`} className="text-sm">社員ページ</Link>}>
              {accounts.length === 0 ? (
                <p className="text-sm text-muted">{c.kind === "LEAVE" ? "残っているアカウントはありません。" : "まだありません。作成の手順にチェックすると増えます。"}</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {accounts.map((a) => (
                    <li key={a.id}>
                      <Link href={`/onoff/services/${a.serviceId}`}>{a.serviceName}</Link>
                      {a.loginId ? <span className="text-muted">　{a.loginId}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
              {c.kind === "LEAVE" && accounts.length > 0 ? (
                <p className="mt-2 text-xs text-muted">削除の手順にチェックすると、ここから消えます。手順が無いサービスは、サービスのページで「削除済み」にしてください。</p>
              ) : null}
            </Card>
          ) : null}
          {c.personId ? (
            <Card title={c.kind === "LEAVE" ? "返してもらう貸与物" : "貸している貸与物"}>
              {assets.length === 0 ? (
                <p className="text-sm text-muted">{c.kind === "LEAVE" ? "貸している物はありません。" : "まだありません。貸与物のページで利用者にこの人を選ぶと出ます。"}</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {assets.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2">
                      <span>
                        <Link href={`/onoff/assets/${a.id}`}>
                          {a.category}　{assetLabel(a)}
                        </Link>
                        {a.name && a.assetNo ? <span className="text-muted">　{a.name}</span> : null}
                      </span>
                      {c.kind === "LEAVE" ? (
                        <ActionForm action={returnAsset} submitLabel="返却された" submitVariant="secondary">
                          <input type="hidden" name="id" value={a.id} />
                        </ActionForm>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {c.kind === "LEAVE" && assets.length > 0 ? <p className="mt-2 text-xs text-muted">「返却された」を押すと、利用者を外して「保管」にします。</p> : null}
            </Card>
          ) : null}

          <Card title="入力する情報">
            <ActionForm action={updateCaseInputs} submitLabel="保存" className={`${STACK_FORM} gap-3`}>
              <input type="hidden" name="id" value={c.id} />
              {INPUT_KEY_LIST.map((k) =>
                k === "email" ? (
                  <Textarea key={k} label={INPUT_KEYS[k]} id={`case-${k}`} name={k} defaultValue={c[k] ?? ""} placeholder="名刺に載せるアドレス（複数なら改行）" />
                ) : (
                  <Input key={k} label={INPUT_KEYS[k]} id={`case-${k}`} name={k} defaultValue={c[k] ?? ""} />
                ),
              )}
              <p className="text-xs text-muted">パスワードはここに書かず 1Password で渡してください。</p>
            </ActionForm>
            {phone ? <p className="mt-3 text-xs text-muted">会社代表番号（名刺用）：{phone}</p> : null}
          </Card>

          {c.kind === "JOIN" ? (
            <Fold title="Jinjer 登録項目">
              <ActionForm action={updateJinjer} submitLabel="保存" className={`${STACK_FORM} gap-3`}>
                <input type="hidden" name="id" value={c.id} />
                {JINJER_FIELDS.map((f) =>
                  f.options ? (
                    <Select
                      key={f.key}
                      label={f.label}
                      id={`jinjer-${f.key}`}
                      name={f.key}
                      defaultValue={jv(f.key)}
                      options={[
                        { value: "", label: "—" },
                        ...[...(jv(f.key) && !f.options.includes(jv(f.key)) ? [jv(f.key)] : []), ...f.options].map((o) => ({ value: o, label: o })),
                      ]}
                    />
                  ) : (
                    <Input key={f.key} label={f.label} id={`jinjer-${f.key}`} name={f.key} defaultValue={jv(f.key)} placeholder={f.hint} />
                  ),
                )}
                <p className="text-xs text-muted">発令年月日は登録日を入れる（入社日を過ぎていれば入社日）。業務委託・派遣は原則登録しない。</p>
              </ActionForm>
            </Fold>
          ) : null}

          <Fold title="基本情報を編集">
            <div className="[&_.grid]:grid-cols-1">
            <CaseForm
              action={updateCase}
              caseId={c.id}
              kindEditable={false}
              submitLabel="保存"
              shokuseiOptions={caseShokusei?.options}
              initial={{
                kind: c.kind,
                name: c.name,
                nameKana: c.nameKana ?? "",
                nameRoman: c.nameRoman ?? "",
                company: c.company,
                department: c.department ?? "",
                employment: c.employment,
                color: c.color ?? "",
                joinDate: isoDate(c.joinDate),
                lastWorkDate: isoDate(c.lastWorkDate),
                leaveDate: isoDate(c.leaveDate),
                note: c.note ?? "",
                shokuseiId: c.shokuseiId ? String(c.shokuseiId) : "",
              }}
            />
            </div>
          </Fold>

          {c.note ? <div className="card whitespace-pre-wrap text-sm">{c.note}</div> : null}
        </aside>
      </div>
    </>
  );
}
