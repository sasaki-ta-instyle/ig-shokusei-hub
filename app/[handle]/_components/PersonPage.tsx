/**
 * 人のページ（/<handle>、本人の / も同じ）。上から：プロフィール（職制・入社日・MBTI。グレード・前回の昇降格・年齢は畳む）→ 三人組（管理者が組む。360度評価もこの組）→ タレント（報酬・指標・360度評価）→ 上長メモ → ダッシュボード。
 * タレントと個人インフラ（報酬・評価・お金の数字）は既定で畳み、見出しを押すと開く（./Reveal.tsx）。
 * 指標は今期（半期）の値を表に出す。「前期と比べる」指標は前期と並べ、過去の値はカードの中に畳んでおく。
 * 何を出すかは lib/talent/access の talentAccess で決め、見せない項目はそもそも DB から読まない（読んでから隠さない）。
 * ダッシュボード（タスク・ログ・月別）は本人か、台帳を見られる人（ledger.view）のときだけ。
 * 入退社（./OnoffBlock.tsx）は onoff.use の人だけ。社員台帳にひも付いていなければ出さない。
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ActionForm, Badge, Budoux, Card, EmptyState, GradeChip, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { HomeDashboard } from "@/app/_components/HomeDashboard";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { can, type Actor } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import { formatDate, formatYearMonth, formatYen } from "@/lib/format";
import { canEditInfra, canEditLeadNote, canViewPersonCost, canViewR360, talentAccess } from "@/lib/talent/access";
import { loadPersonCosts } from "@/lib/pl/queries";
import { PersonCostDetail } from "@/components/person-cost/PersonCost";
import { latestResultFor } from "@/lib/r360/data";
import { groupPeersOf } from "@/lib/r360/groups";
import { R360Block } from "./R360Block";
import { GoalBlock } from "./GoalBlock";
import { goalAccess } from "@/lib/goals/access";
import { getCurrentGoalPeriod, loadDirectSupervisors, loadGoalSheet } from "@/lib/goals/data";
import type { ValueScoreView } from "@/lib/goals/score";
import { loadAutoValueScores } from "@/lib/goals/value-score";
import { Reveal } from "./Reveal";
import { RevealAll } from "./RevealAll";
import { PersonalInfra } from "./PersonalInfra";
import { OnoffBlock } from "./OnoffBlock";
import { ageOn, bonusPeriodKey, compensationByGrade, currentCompensation, currentGrade, lastPromotionOrDemotion, tenure } from "@/lib/talent/history";
import { isPayUndisclosed } from "@/lib/talent/grades";
import { MBTI_EXAMPLE } from "@/lib/talent/mbti";
import {
  comparableValue,
  formatMetricValue,
  latestYearKey,
  periodKeyOf,
  periodLabel,
  previousPeriodKey,
  summarizeHalf,
  visibleLevels,
  type HalfSummary,
} from "@/lib/talent/metrics";
import { totalCaption, withShownTotals } from "@/lib/talent/metric-totals";
import { PAID_LEAVE_METRIC_KEY, paidLeaveTerm } from "@/lib/talent/paid-leave";
import type { TalentGranularity, TalentUnit, TalentVisibility } from "@/db/schema";
import {
  loadCompensation,
  loadGradeChanges,
  loadGradeHistoryDetail,
  loadLeadNotes,
  loadMetricsFor,
  loadPageHandles,
  loadPersonalDetail,
  loadTalentBasic,
  loadTrioMembers,
} from "@/lib/talent/queries";
import { deleteGradeChange, saveProfile } from "../actions";
import {
  CompensationForm,
  CompensationHistory,
  GradeChangeForm,
  LeadNoteEditForm,
  LeadNoteForm,
  MetricValueForm,
  MetricValueItem,
  type CompensationRow,
} from "./TalentForms";

export async function PersonPage({ viewer, memberId }: { viewer: Actor; memberId: number }) {
  const [subject] = await loadMemberRefs([memberId]);
  if (!subject || subject.archived) notFound();
  const access = talentAccess(viewer, subject.ref);
  if (!access.basic) forbidden();
  const self = viewer.id === memberId;
  // 代表（評価面談で見る人）には畳んだところを最初から開いて出す（見られる範囲は lib/authz の isOwner）
  const ownerView = viewer.isOwner === true;
  const showDashboard = self || can(viewer, "ledger.view", subject.ref);
  const today = todayIso();
  // 360度評価の結果（点数だけ）：締めた期は talent.viewDetail と同じ範囲（lib/authz の r360.viewResult）、回答中の期は本人だけ。見られないときは読まない
  const r360View = canViewR360(viewer, subject.ref);
  // 目標シート（今の期）：goal.view と GOAL_AUDIENCE（lib/goals/access）。見られないときは読まない
  const goalView = goalAccess(viewer, subject.ref).view;

  const [basic, changes, personal, gradeHistory, compensation, metrics, notes, trioMembers, handles, r360, trioPeers] = await Promise.all([
    loadTalentBasic(memberId),
    loadGradeChanges([memberId]),
    access.detail ? loadPersonalDetail(memberId) : Promise.resolve(null),
    access.detail ? loadGradeHistoryDetail(memberId) : Promise.resolve(null),
    access.compensation ? loadCompensation(memberId) : Promise.resolve(null),
    loadMetricsFor(memberId, visibleLevels(access)),
    access.notes ? loadLeadNotes(memberId) : Promise.resolve(null),
    loadTrioMembers(),
    loadPageHandles(),
    r360View ? latestResultFor(memberId, { includeOpen: self }) : Promise.resolve(null),
    groupPeersOf(memberId), // 三人組（組に入っていなければ null）
  ]);
  const goalPeriod = goalView ? await getCurrentGoalPeriod() : null;
  const goalSheet = goalPeriod ? await loadGoalSheet(memberId, goalPeriod.code) : null;
  // 目標シートのボーナス ⑥⑪ に使う直属上司（上長の登録の今の値。null = 不在）
  const goalSupervisor = goalPeriod ? ((await loadDirectSupervisors([memberId])).get(memberId) ?? null) : null;
  // 目標シートの ① VALUE評価（360度評価の値）は、360度評価を見られる人の分だけ読む
  const goalValueScore: ValueScoreView =
    goalSheet && goalPeriod && r360View
      ? { visible: true, auto: (await loadAutoValueScores([memberId], goalPeriod.code)).get(memberId) ?? null }
      : { visible: false };
  if (!basic) notFound();
  // 一人にかかっている金額：管理者と、主な職制が同じ職制長だけ（cost.viewPersonTotal）。見られないときは読まない
  const personCost = canViewPersonCost(viewer, { memberId, primaryShokuseiId: basic.primaryShokuseiId })
    ? ((await loadPersonCosts([memberId], today)).get(memberId) ?? null)
    : null;

  const grade = currentGrade(changes, today);
  const lastChange = access.detail ? lastPromotionOrDemotion(changes, today) : null;
  const comp = compensation ? currentCompensation(compensation, today) : null;
  // グレード I は月収・年収を明かさず、ボーナスも出ない：記録の有無にかかわらず一律「-」
  const payUndisclosed = isPayUndisclosed(grade);
  // グレードの履歴に添える月収・年収と、ボーナスの履歴（どちらも detail のときだけ。グレード I の期間の行は出さない）
  const payByGrade = gradeHistory && compensation ? compensationByGrade(gradeHistory, compensation) : new Map<string, null>();
  const bonusRows = (compensation ?? []).flatMap((c) =>
    c.lastBonus !== null && !isPayUndisclosed(currentGrade(changes, c.effectiveOn)) ? [{ id: c.id, effectiveOn: c.effectiveOn, lastBonus: c.lastBonus, note: c.note }] : [],
  );
  const t = tenure(basic.hireDate, today);
  const age = personal ? ageOn(personal.birthDate, today) : null;
  const gradeView = can(viewer, "talent.viewGrade", { memberId });
  const shokuseiLabel = [basic.primaryShokuseiName, ...basic.extraShokuseiNames].filter(Boolean).join("・") || "—";

  return (
    <>
      <PageHeader
        eyebrow={self ? "HOME" : "MEMBER"}
        title={self ? `${basic.name}のホーム` : basic.name}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {self && access.detail ? <Badge tone="muted">報酬は本人・管理者・職制長だけ、指標は本人と上長ラインだけに見えています</Badge> : null}
            <RevealAll />
          </div>
        }
      />

      {/* プロフィール：職制・入社日・MBTI は出したまま、グレード・前回の昇降格・年齢は畳む（見られる人だけ） */}
      <section className="mb-4 grid grid-cols-3 gap-3" aria-label="プロフィール">
        <Fact label="職制" value={shokuseiLabel} />
        <Fact
          label="入社日"
          value={basic.hireDate ? formatDate(basic.hireDate, { withYear: true }) : "未登録"}
          sub={t ? `勤続 ${t.years} 年 ${t.months} か月` : undefined}
        />
        <Fact label="MBTI" value={basic.mbti ?? "未登録"} />
      </section>
      {gradeView || access.detail || personal ? (
        <Reveal title="グレード・年齢" note="グレード・前回の昇降格・年齢" className="mb-8" defaultOpen={ownerView}>
          <div className="grid grid-cols-3 gap-3">
            {gradeView ? <Fact label="グレード" value={grade ? <GradeChip grade={grade} /> : "未登録"} /> : null}
            {access.detail ? (
              <Fact
                label="前回の昇降格"
                value={lastChange ? formatDate(lastChange.date, { withYear: true }) : "なし"}
                sub={
                  lastChange ? (
                    <span className="inline-flex items-center gap-1">
                      {lastChange.kind}
                      <GradeChip grade={lastChange.from} className="text-[10px]" />→<GradeChip grade={lastChange.to} className="text-[10px]" />
                    </span>
                  ) : undefined
                }
              />
            ) : null}
            {personal ? (
              <Fact
                label="年齢"
                value={age !== null ? `${age} 歳` : "未登録"}
                sub={personal.birthDate ? `${formatDate(personal.birthDate, { withYear: true })}生まれ` : undefined}
              />
            ) : null}
          </div>
        </Reveal>
      ) : (
        <div className="mb-8" />
      )}

      {/* 三人組（管理者が組む。組に入っていなければ出さない） */}
      {trioPeers ? <TrioSection peers={trioPeers} members={trioMembers} handles={handles} /> : null}

      {/* タレント：報酬・指標 */}
      {access.detail || access.compensation || metrics.metrics.length > 0 || r360View ? (
        <Reveal title="タレント" note="報酬・指標・360度評価・グレードとボーナスの履歴" defaultOpen={ownerView}>
          {access.compensation ? (
            <div className="mb-6 grid grid-cols-3 gap-3">
              <Fact label="月収" value={payUndisclosed ? "-" : comp ? formatYen(comp.monthlySalary) : "未登録"} sub={!payUndisclosed && comp ? `${formatDate(comp.effectiveOn, { withYear: true })} から` : undefined} />
              <Fact label="年収" value={payUndisclosed ? "-" : comp ? formatYen(comp.annualSalary) : "未登録"} sub={payUndisclosed ? undefined : (comp?.note ?? undefined)} />
              <Fact
                label="前回ボーナス"
                value={payUndisclosed ? "-" : comp ? (comp.lastBonus !== null ? formatYen(comp.lastBonus) : "-") : "未登録"}
                sub={!payUndisclosed && comp && comp.lastBonus !== null ? periodLabel(bonusPeriodKey(comp.effectiveOn)) : undefined}
              />
            </div>
          ) : null}

          {metrics.metrics.length > 0 ? (
            <div className="grid grid-cols-3 gap-3">
              {metrics.metrics.map((m) => (
                <MetricCard
                  key={m.id}
                  memberId={memberId}
                  editable={access.edit}
                  metric={m}
                  values={withShownTotals(
                    m.key,
                    metrics.values.filter((x) => x.metricId === m.id),
                    { hireDate: basic.hireDate, gradeChanges: changes },
                  )}
                  today={today}
                  hireDate={basic.hireDate}
                />
              ))}
            </div>
          ) : null}

          {r360View ? <R360Block memberId={memberId} latest={r360} /> : null}

          {access.detail && gradeHistory ? (
            <div className="mt-6 grid grid-cols-2 gap-6">
              <div>
                <h4 className="mb-2 text-sm font-semibold">グレードの履歴</h4>
                {gradeHistory.length === 0 ? (
                  <p className="text-sm text-muted">まだありません</p>
                ) : (
                  <Table dense head={<tr><Th className="w-24 whitespace-nowrap">適用月</Th><Th className="w-20 whitespace-nowrap">グレード</Th>{compensation ? <><Th num className="w-32 whitespace-nowrap">月収</Th><Th num className="w-32 whitespace-nowrap">年収</Th></> : null}<Th className="pl-8!">メモ</Th>{access.edit ? <Th className="w-px whitespace-nowrap" /> : null}</tr>}>
                    {gradeHistory.map((g) => {
                      // そのグレードの期間の報酬。グレード I は月収・年収を明かさない（一律「-」）
                      const pay = isPayUndisclosed(g.grade) ? null : (payByGrade.get(g.effectiveOn) ?? null);
                      return (
                      <tr key={g.id}>
                        <Td className="tabular-nums whitespace-nowrap">{formatYearMonth(g.effectiveOn)}</Td>
                        <Td className="whitespace-nowrap">
                          <GradeChip grade={g.grade} className="text-xs" />
                        </Td>
                        {compensation ? (
                          <>
                            <Td num className="whitespace-nowrap">{pay ? formatYen(pay.monthlySalary) : "-"}</Td>
                            <Td num className="whitespace-nowrap">{pay ? formatYen(pay.annualSalary) : "-"}</Td>
                          </>
                        ) : null}
                        <Td className="min-w-40 pl-8! text-muted">{g.note ?? ""}</Td>
                        {access.edit ? (
                          <Td className="w-px">
                            <ActionForm action={deleteGradeChange} submitLabel="消す" submitVariant="secondary" confirmMessage="このグレードの行を消します。よろしいですか？">
                              <input type="hidden" name="memberId" value={memberId} />
                              <input type="hidden" name="id" value={g.id} />
                            </ActionForm>
                          </Td>
                        ) : null}
                      </tr>
                      );
                    })}
                  </Table>
                )}
              </div>
              {compensation ? (
              <div>
                <h4 className="mb-2 text-sm font-semibold">ボーナスの履歴</h4>
                {bonusRows.length === 0 ? (
                  <p className="text-sm text-muted">まだありません</p>
                ) : (
                  <Table dense head={<tr><Th className="w-24 whitespace-nowrap">期</Th><Th className="w-24 whitespace-nowrap">支給月</Th><Th num className="w-32 whitespace-nowrap">ボーナス</Th><Th className="pl-8!">メモ</Th></tr>}>
                    {bonusRows.map((c) => (
                      <tr key={c.id}>
                        <Td className="whitespace-nowrap">{periodLabel(bonusPeriodKey(c.effectiveOn))}</Td>
                        <Td className="tabular-nums whitespace-nowrap">{formatYearMonth(c.effectiveOn)}</Td>
                        <Td num className="whitespace-nowrap">{formatYen(c.lastBonus)}</Td>
                        <Td className="pl-8! text-muted">{c.note ?? ""}</Td>
                      </tr>
                    ))}
                  </Table>
                )}
              </div>
              ) : null}
            </div>
          ) : null}

          {access.edit ? (
            <details className="mt-6 rounded-[var(--r)] bg-surface p-4">
              <summary className="cursor-pointer font-semibold">入力・訂正する（管理者）</summary>
              <div className="mt-4 flex flex-col gap-6">
                <EditBlock title="プロフィール" how="今の値を書き換えます。空にした項目は消えます">
                  <ActionForm action={saveProfile} submitLabel="プロフィールを保存" className="flex-wrap">
                    <input type="hidden" name="memberId" value={memberId} />
                    <Input id="profile-birthDate" label="生年月日" name="birthDate" type="date" defaultValue={personal?.birthDate ?? ""} />
                    <Input id="profile-mbti" label="MBTI" name="mbti" placeholder={MBTI_EXAMPLE} maxLength={6} defaultValue={basic.mbti ?? ""} />
                  </ActionForm>
                  <p className="mt-2 text-xs text-muted">
                    名前・職制・役割・上長は <Link href="/admin?tab=members">管理 → メンバー</Link>、三人組は <Link href="/admin?tab=r360">管理 → 360度評価</Link>、入社日・雇用区分は入退社の社員のページで直します
                  </p>
                </EditBlock>
                <EditBlock title="グレード" how="適用日ごとに履歴へ足します。間違えた行は上の「グレードの履歴」で消してから入れ直します">
                  <GradeChangeForm memberId={memberId} today={today} currentGrade={grade} />
                </EditBlock>
                <EditBlock title="報酬（月収・年収・ボーナス）" how="適用日ごとに足します。入れた行は下の表の「直す」「消す」で直せます。月収・年収は上の「グレードの履歴」、ボーナスは「ボーナスの履歴」に出ます">
                  <CompensationForm memberId={memberId} today={today} currentGrade={grade} />
                  {compensation && compensation.length > 0 ? (
                    <div className="mt-4">
                      <CompensationHistory
                        memberId={memberId}
                        editable
                        // その日にグレード I（報酬を明かさない）だった行は一律「-」。金額はクライアントへ渡さない
                        rows={compensation.map((c): CompensationRow =>
                          isPayUndisclosed(currentGrade(changes, c.effectiveOn))
                            ? { id: c.id, effectiveOn: c.effectiveOn, hidden: true }
                            : { ...c, hidden: false },
                        )}
                      />
                    </div>
                  ) : null}
                </EditBlock>
                <EditBlock title="指標" how="同じ指標・同じ期間の値は上書きします。入れた値は各指標の「これまでの値」で直す・消すができます">
                  <MetricValueForm
                    memberId={memberId}
                    metrics={metrics.metrics.map((m) => ({ id: m.id, label: m.label, unit: m.unit, granularity: m.granularity, currentKey: periodKeyOf(m.granularity, today) }))}
                  />
                </EditBlock>
              </div>
            </details>
          ) : null}
        </Reveal>
      ) : null}

      {/* 目標シート（今の期）。代表には開いて出す */}
      {goalView ? (
        <Reveal title="目標シート" note="今期の状態・昇格とボーナスのポイント" defaultOpen={ownerView}>
          <GoalBlock memberId={memberId} period={goalPeriod} sheet={goalSheet} hireDate={basic.hireDate}
            gradeAtPeriodEnd={goalPeriod ? currentGrade(changes, goalPeriod.endDate) : null}
            supervisor={goalSupervisor} valueScore={goalValueScore} />
        </Reveal>
      ) : null}

      {/* 個人インフラ（手当・ツール）。報酬と同じ範囲で見せ、本人と管理者が入れる */}
      {access.compensation ? (
        <PersonalInfra
          memberId={memberId}
          editable={canEditInfra(viewer, memberId)}
          showAdminLink={can(viewer, "master.edit", null)}
          grades={changes}
          today={today}
          defaultOpen={ownerView}
          shokuseiId={basic.primaryShokuseiId}
        />
      ) : null}

      {/* かかっている金額（月収・手当・法定福利費・ツール・PL外のアカウント）。管理者と主な職制の職制長だけ */}
      {personCost ? (
        <Reveal title="かかっている金額" note="月収・手当・法定福利費・個人インフラ・PL外のアカウントの月と年の合計">
          <PersonCostDetail cost={personCost} />
        </Reveal>
      ) : null}

      {/* 入退社（アカウント・貸与物・手続き）。onoff.use の人だけ、社員台帳にひも付いているときだけ */}
      {can(viewer, "onoff.use", null) ? <OnoffBlock viewer={viewer} memberId={memberId} /> : null}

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

type MetricDef = { id: number; key: string; label: string; unit: TalentUnit; granularity: TalentGranularity; visibility: TalentVisibility; comparePrevious: boolean };
/** total は保存した分母、shownTotal は画面に出す分母（有休は付与表から。lib/talent/paid-leave.ts）。 */
type MetricValue = { id: number; periodKey: string; value: number; total: number | null; shownTotal: number | null; note: string | null };

/**
 * 指標カード：今期の値。comparePrevious なら前期と並べて差を出す。過去の値は「これまでの値」に畳み、管理者はそこで 1 つずつ直す・消す。
 * 年ごとの指標は人ごとに基準日が違うので、値の入っている最新の年を出す（有休は基準日と有効期限を添える）。
 */
function MetricCard({
  memberId,
  metric,
  values,
  today,
  hireDate,
  editable,
}: {
  memberId: number;
  metric: MetricDef;
  values: readonly MetricValue[];
  today: string;
  hireDate: string | null;
  editable: boolean;
}) {
  const yearly = metric.granularity === "year";
  const current = yearly ? latestYearKey(values, periodKeyOf("year", today)) : periodKeyOf("half", today);
  const previous = previousPeriodKey(current);
  // 分母は表示用（shownTotal）でまとめる
  const shown = values.map((x) => ({ ...x, total: x.shownTotal }));
  const now = summarizeHalf(metric, shown, current);
  const prev = metric.comparePrevious ? summarizeHalf(metric, shown, previous) : null;
  const caption = metric.unit === "ratio" ? totalCaption(metric.key) : null;
  const term = metric.key === PAID_LEAVE_METRIC_KEY ? paidLeaveTerm(hireDate, current) : null;
  const nowTitle = yearly ? periodLabel(current) : `今期（${periodLabel(current)}）`;
  const prevTitle = yearly ? periodLabel(previous) : `前期（${periodLabel(previous)}）`;
  return (
    <Card className="!p-4">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-xs text-muted">
          {metric.label}
          {caption ? <span className="ml-2">{caption}</span> : null}
        </div>
        {metric.visibility === "lead_only" ? <Badge tone="warning">上長ラインだけ</Badge> : null}
      </div>
      {metric.comparePrevious ? (
        <>
          <div className="mt-1 grid grid-cols-2 gap-3">
            <HalfValue title={nowTitle} unit={metric.unit} summary={now} strong />
            <HalfValue title={prevTitle} unit={metric.unit} summary={prev} />
          </div>
          {now && prev ? <div className="mt-2 text-xs text-muted">{changeText(metric.unit, now, prev)}</div> : null}
        </>
      ) : (
        <HalfValue title={nowTitle} unit={metric.unit} summary={now} strong />
      )}
      {term ? (
        <div className="mt-1 text-xs text-muted">
          基準日 {formatDate(term.grantedOn, { withYear: true })}・{formatDate(term.expiresOn, { withYear: true })} まで有効
        </div>
      ) : null}
      {values.length > 0 ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-muted">これまでの値（{values.length}）</summary>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {values.map((x) => (
              <MetricValueItem key={x.id} memberId={memberId} metric={{ id: metric.id, unit: metric.unit }} value={x} editable={editable} />
            ))}
          </ul>
        </details>
      ) : null}
    </Card>
  );
}

function HalfValue({ title, unit, summary, strong }: { title: string; unit: TalentUnit; summary: HalfSummary | null; strong?: boolean }) {
  return (
    <div>
      <div className="mt-1 text-xs text-muted">{title}</div>
      {summary ? (
        <>
          <div className={`tabular-nums font-display font-semibold ${strong ? "text-2xl" : "text-xl text-muted"}`}>{formatMetricValue(unit, summary.value, summary.total)}</div>
          <div className="text-xs text-muted">
            {[summaryNote(unit, summary), summary.note].filter(Boolean).join("・")}
          </div>
        </>
      ) : (
        <div className="mt-1 text-sm text-muted">まだ値がありません</div>
      )}
    </div>
  );
}

/** 月ごとの指標をまとめたときの添え書き。 */
function summaryNote(unit: TalentUnit, s: HalfSummary): string {
  if (s.months <= 1 && !s.summed) return "";
  if (s.summed && s.months === 1) return "1 か月分";
  if (s.summed && unit === "ratio") return `${s.months} か月の合計`;
  if (s.summed) return `${s.months} か月の合計・月平均 ${formatMetricValue(unit, s.value / s.months)}`;
  return `${s.months} か月の平均`;
}

/** 前期との差。合計した指標は月平均どうしで比べる（今期が途中でも比べられるように）。 */
function changeText(unit: TalentUnit, now: HalfSummary, prev: HalfSummary): string {
  const diff = comparableValue(now) - comparableValue(prev);
  const basis = now.summed ? "月平均で" : "";
  if (Math.abs(diff) < 0.005) return `前期と${basis}同じ`;
  const word = now.summed || unit === "count" || unit === "days" || unit === "hours" || unit === "ratio" ? (diff > 0 ? "多い" : "少ない") : diff > 0 ? "高い" : "低い";
  // ◯/◯ は分子（使った回数）どうしで比べる
  return `前期より${basis} ${formatMetricValue(unit === "ratio" ? "count" : unit, Math.abs(diff))} ${word}`;
}

type TrioMember = Awaited<ReturnType<typeof loadTrioMembers>>[number];

/** 三人組：管理者が組んだ組（管理 → 360度評価。lib/r360/groups.ts）。360度評価はこの組でお互いを評価する。本人は並べない。 */
function TrioSection({ peers, members, handles }: { peers: { id: number; name: string }[]; members: TrioMember[]; handles: Map<number, string> }) {
  const byId = new Map(members.map((m) => [m.id, m]));
  return (
    <section className="mb-8" aria-label="三人組">
      <h3 className="mb-3">三人組</h3>
      <div className="rounded-[var(--r)] bg-surface px-4 py-3">
        {peers.length === 0 ? (
          <p className="text-sm text-muted">ほかの人がいません</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {peers.map((p) => {
              const handle = handles.get(p.id);
              return (
                <li key={p.id} className="rounded-[var(--r-sm)] bg-surface-2 px-3 py-2">
                  <div className="text-sm font-semibold">{handle ? <Link href={`/${handle}`}>{p.name}</Link> : p.name}</div>
                  <div className="text-xs text-muted">{byId.get(p.id)?.primaryShokuseiName ?? "—"}</div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** 入力パネルの 1 まとまり：何を入れるか（見出し）と、保存したら何が起きるか（how）を先に見せる。 */
function EditBlock({ title, how, children }: { title: string; how: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-3">
        <h4 className="text-sm font-semibold">{title}</h4>
        <span className="text-xs text-muted">{how}</span>
      </div>
      {children}
    </div>
  );
}

function Fact({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="tabular-nums mt-1 font-display text-xl font-semibold">{value}</div>
      {sub ? <div className="mt-1 text-xs text-muted">{sub}</div> : null}
    </div>
  );
}
