/**
 * 人のページ（/<handle>、本人の / も同じ）。上から：プロフィール → タレント（報酬・指標）→ 上長メモ → ダッシュボード。
 * 何を出すかは lib/talent/access の talentAccess で決め、見せない項目はそもそも DB から読まない（読んでから隠さない）。
 * ダッシュボード（タスク・ログ・月別）は本人か、台帳を見られる人（ledger.view）のときだけ。
 */
import { forbidden, notFound } from "next/navigation";
import { ActionForm, Badge, Budoux, Card, EmptyState, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { HomeDashboard } from "@/app/_components/HomeDashboard";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { can, type Actor } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import { formatDate, formatYen } from "@/lib/format";
import { canEditLeadNote, talentAccess } from "@/lib/talent/access";
import { currentCompensation, currentGrade, lastPromotionOrDemotion, tenure } from "@/lib/talent/history";
import { formatMetricValue, periodKeyOf, periodLabel, visibleLevels } from "@/lib/talent/metrics";
import {
  loadCompensation,
  loadGradeChanges,
  loadGradeHistoryDetail,
  loadLeadNotes,
  loadMetricsFor,
  loadTalentBasic,
} from "@/lib/talent/queries";
import { deleteCompensation, deleteGradeChange, saveHireDate } from "../actions";
import { CompensationForm, GradeChangeForm, LeadNoteEditForm, LeadNoteForm, MetricValueForm } from "./TalentForms";

/** 指標カードに並べる過去の数（最新を除く）。 */
const HISTORY_COUNT = { month: 5, half: 3 } as const;

export async function PersonPage({ viewer, memberId }: { viewer: Actor; memberId: number }) {
  const [subject] = await loadMemberRefs([memberId]);
  if (!subject || subject.archived) notFound();
  const access = talentAccess(viewer, subject.ref);
  if (!access.basic) forbidden();
  const self = viewer.id === memberId;
  const showDashboard = self || can(viewer, "ledger.view", subject.ref);
  const today = todayIso();

  const [basic, changes, gradeHistory, compensation, metrics, notes] = await Promise.all([
    loadTalentBasic(memberId),
    loadGradeChanges([memberId]),
    access.detail ? loadGradeHistoryDetail(memberId) : Promise.resolve(null),
    access.detail ? loadCompensation(memberId) : Promise.resolve(null),
    loadMetricsFor(memberId, visibleLevels(access)),
    access.notes ? loadLeadNotes(memberId) : Promise.resolve(null),
  ]);
  if (!basic) notFound();

  const grade = currentGrade(changes, today);
  const lastChange = access.detail ? lastPromotionOrDemotion(changes, today) : null;
  const comp = compensation ? currentCompensation(compensation, today) : null;
  const t = tenure(basic.hireDate, today);
  const shokuseiLabel = [basic.primaryShokuseiName, ...basic.extraShokuseiNames].filter(Boolean).join("・") || "—";

  return (
    <>
      <PageHeader
        eyebrow={self ? "HOME" : "MEMBER"}
        title={self ? `${basic.name}さんのホーム` : `${basic.name}さん`}
        actions={self && access.detail ? <Badge tone="muted">報酬・指標は本人と上長ラインだけに見えています</Badge> : null}
      />

      {/* プロフィール */}
      <section className="mb-8 grid grid-cols-4 gap-3" aria-label="プロフィール">
        <Fact label="職制" value={shokuseiLabel} />
        <Fact label="グレード" value={grade ?? "未登録"} />
        <Fact
          label="入社日"
          value={basic.hireDate ? formatDate(basic.hireDate, { withYear: true }) : "未登録"}
          sub={t ? `勤続 ${t.years} 年 ${t.months} か月` : undefined}
        />
        {access.detail ? (
          <Fact
            label="前回の昇降格"
            value={lastChange ? formatDate(lastChange.date, { withYear: true }) : "なし"}
            sub={lastChange ? `${lastChange.kind}（${lastChange.from} → ${lastChange.to}）` : undefined}
          />
        ) : null}
      </section>

      {/* タレント：報酬・指標 */}
      {access.detail || metrics.metrics.length > 0 ? (
        <section className="mb-12" aria-label="タレント">
          <h3 className="mb-3">タレント</h3>
          {access.detail ? (
            <div className="mb-6 grid grid-cols-4 gap-3">
              <Fact label="月収" value={comp ? formatYen(comp.monthlySalary) : "未登録"} sub={comp ? `${formatDate(comp.effectiveOn, { withYear: true })} から` : undefined} />
              <Fact label="年収" value={comp ? formatYen(comp.annualSalary) : "未登録"} sub={comp?.note ?? undefined} />
            </div>
          ) : null}

          {metrics.metrics.length > 0 ? (
            <div className="grid grid-cols-3 gap-3">
              {metrics.metrics.map((m) => {
                const vals = metrics.values.filter((x) => x.metricId === m.id);
                const [latest, ...rest] = vals;
                return (
                  <Card key={m.id} className="!p-4">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="text-xs text-muted">{m.label}</div>
                      {m.visibility === "lead_only" ? <Badge tone="warning">上長ラインだけ</Badge> : null}
                    </div>
                    {latest ? (
                      <>
                        <div className="tabular-nums mt-1 font-display text-2xl font-semibold">{formatMetricValue(m.unit, latest.value)}</div>
                        <div className="text-xs text-muted">{periodLabel(latest.periodKey)}{latest.note ? `・${latest.note}` : ""}</div>
                        {rest.length > 0 ? (
                          <ul className="mt-3 flex flex-col gap-1 text-sm">
                            {rest.slice(0, HISTORY_COUNT[m.granularity]).map((x) => (
                              <li key={x.periodKey} className="flex justify-between gap-2">
                                <span className="text-muted">{periodLabel(x.periodKey)}</span>
                                <span className="tabular-nums">{formatMetricValue(m.unit, x.value)}</span>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </>
                    ) : (
                      <div className="mt-1 text-sm text-muted">まだ値がありません</div>
                    )}
                  </Card>
                );
              })}
            </div>
          ) : null}

          {access.detail && gradeHistory && compensation ? (
            <div className="mt-6 grid grid-cols-2 gap-6">
              <div>
                <h4 className="mb-2 text-sm font-semibold">グレードの履歴</h4>
                {gradeHistory.length === 0 ? (
                  <p className="text-sm text-muted">まだありません</p>
                ) : (
                  <Table dense head={<tr><Th>適用日</Th><Th>グレード</Th><Th>メモ</Th>{access.edit ? <Th /> : null}</tr>}>
                    {gradeHistory.map((g) => (
                      <tr key={g.id}>
                        <Td className="tabular-nums whitespace-nowrap">{formatDate(g.effectiveOn, { withYear: true })}</Td>
                        <Td className="font-medium">{g.grade}</Td>
                        <Td className="text-muted">{g.note ?? ""}</Td>
                        {access.edit ? (
                          <Td>
                            <ActionForm action={deleteGradeChange} submitLabel="消す" submitVariant="secondary" confirmMessage="このグレードの行を消します。よろしいですか？">
                              <input type="hidden" name="memberId" value={memberId} />
                              <input type="hidden" name="id" value={g.id} />
                            </ActionForm>
                          </Td>
                        ) : null}
                      </tr>
                    ))}
                  </Table>
                )}
              </div>
              <div>
                <h4 className="mb-2 text-sm font-semibold">報酬の履歴</h4>
                {compensation.length === 0 ? (
                  <p className="text-sm text-muted">まだありません</p>
                ) : (
                  <Table dense head={<tr><Th>適用日</Th><Th num>月収</Th><Th num>年収</Th>{access.edit ? <Th /> : null}</tr>}>
                    {compensation.map((c) => (
                      <tr key={c.id}>
                        <Td className="tabular-nums whitespace-nowrap">{formatDate(c.effectiveOn, { withYear: true })}</Td>
                        <Td num>{formatYen(c.monthlySalary)}</Td>
                        <Td num>{formatYen(c.annualSalary)}</Td>
                        {access.edit ? (
                          <Td>
                            <ActionForm action={deleteCompensation} submitLabel="消す" submitVariant="secondary" confirmMessage="この報酬の行を消します。よろしいですか？">
                              <input type="hidden" name="memberId" value={memberId} />
                              <input type="hidden" name="id" value={c.id} />
                            </ActionForm>
                          </Td>
                        ) : null}
                      </tr>
                    ))}
                  </Table>
                )}
              </div>
            </div>
          ) : null}

          {access.edit ? (
            <details className="mt-6 rounded-[var(--r)] bg-surface p-4">
              <summary className="cursor-pointer font-semibold">入力する（管理者）</summary>
              <div className="mt-4 flex flex-col gap-6">
                <ActionForm action={saveHireDate} submitLabel="入社日を保存" className="flex-wrap items-end">
                  <input type="hidden" name="memberId" value={memberId} />
                  <Input label="入社日（空にすると消す）" name="hireDate" type="date" defaultValue={basic.hireDate ?? ""} />
                </ActionForm>
                <GradeChangeForm memberId={memberId} today={today} currentGrade={grade} />
                <CompensationForm memberId={memberId} today={today} currentGrade={grade} />
                <MetricValueForm
                  memberId={memberId}
                  metrics={metrics.metrics.map((m) => ({ id: m.id, label: m.label, unit: m.unit, granularity: m.granularity, currentKey: periodKeyOf(m.granularity, today) }))}
                />
              </div>
            </details>
          ) : null}
        </section>
      ) : null}

      {/* 上長メモ（本人には出さない） */}
      {access.notes && notes ? (
        <section className="mb-12" aria-label="上長メモ">
          <div className="mb-3 flex items-baseline gap-3">
            <h3>上長メモ</h3>
            <span className="text-sm text-muted">上長ラインだけが見られます。本人には見えません</span>
          </div>
          {access.writeNote ? (
            <Card className="mb-4">
              <LeadNoteForm memberId={memberId} today={today} />
            </Card>
          ) : null}
          {notes.length === 0 ? (
            <EmptyState title="まだメモはありません" />
          ) : (
            <ul className="flex flex-col gap-3">
              {notes.map((n) => (
                <li key={n.id} className="rounded-[var(--r)] bg-surface p-4">
                  <div className="flex flex-wrap items-baseline gap-3 text-sm">
                    <span className="tabular-nums font-semibold">{formatDate(n.occurredOn, { withYear: true })}</span>
                    <Badge>{n.scene}</Badge>
                    <span className="text-xs text-muted">記録：{n.authorName}</span>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap">
                    <Budoux>{n.fact}</Budoux>
                  </p>
                  {canEditLeadNote(viewer, subject.ref, n.authorId) ? (
                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs text-muted">直す・消す</summary>
                      <div className="mt-3">
                        <LeadNoteEditForm note={{ id: n.id, occurredOn: n.occurredOn, scene: n.scene, fact: n.fact }} />
                      </div>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {showDashboard ? (
        <section aria-label="ダッシュボード">
          {self ? null : <h3 className="mb-3">仕事</h3>}
          <HomeDashboard viewer={viewer} subjectId={memberId} />
        </section>
      ) : null}
    </>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="tabular-nums mt-1 font-display text-xl font-semibold">{value}</div>
      {sub ? <div className="mt-1 text-xs text-muted">{sub}</div> : null}
    </div>
  );
}
