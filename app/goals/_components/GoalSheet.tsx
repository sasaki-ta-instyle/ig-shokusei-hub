/**
 * 1 人分の目標シート（サーバ）。見出し（名前・職制・今のグレード・期）と 4 つの章（GoalSheetEditor）。
 * 見られるか・どの組を書けるか・円を出すかは lib/goals/access で決め、円は見られるときだけクライアントへ渡す。
 * 表紙の項目（名前・職制・グレード・期）は保存しない：名前と職制はメンバー、グレードは grade_changes、期は periods から出す。
 * SMART 目標のつなぐ先の数字と採点の目安は lib/goals/link-data で見ている人の権限に合わせて作り、円は見られるときだけ渡す。
 * 選べるつなぐ先（本人のプロジェクト名など）は本人の欄を書ける人（本人）にだけ渡す。
 * 締めた期・始まっていない期（lib/goals/periods.ts の goalPeriodEditable）は誰にも入力欄を出さない（サーバの保存も同じ判定で断る）。
 * ① VALUE評価の値は 360度評価から出す（lib/goals/value-score.ts）。その人の 360度評価を見られる人（canViewR360）にだけ読んで渡し、
 * 見られない人には管理者が直した値と理由も渡さない。
 * 評価の対象（入社日から出す）と直属上司（上長の登録から出す）は lib/goals/eligibility.ts で毎回出し、保存しない。
 * 期に目標シートの入力期限（periods.goal_due_date）があれば、締めていない期の見出しに出す（毎朝の通知と同じ日）。
 * 対象外の期は上に注意を出し、昇格は「対象外」、ボーナスはポイントなし・0 円にする（目標は書けるまま）。
 */
import type { ReactNode } from "react";
import { Badge, GradeChip, PageHeader } from "@/components/ui";
import { can, type Actor, type MemberRef } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import { formatDate, formatDateTime } from "@/lib/format";
import type { GoalAccess } from "@/lib/goals/access";
import { goalPeriodLabel, loadDirectSupervisors, loadGoalSheet, type GoalPeriod } from "@/lib/goals/data";
import { ELIGIBILITY_WARNING_TEXT, goalEligibility, notEvaluatedNotice } from "@/lib/goals/eligibility";
import { goalPeriodEditable } from "@/lib/goals/periods";
import { loadGoalInsights, loadGoalLinkChoices } from "@/lib/goals/link-data";
import { getPeriod } from "@/lib/pl/queries";
import { tenurePoint } from "@/lib/goals/score";
import { createDefaultGoalSheet } from "@/lib/goals/sheet";
import type { ValueScoreView } from "@/lib/goals/score";
import { loadAutoValueScores } from "@/lib/goals/value-score";
import { canViewR360 } from "@/lib/talent/access";
import { GRADES, gradeMonthlySalary } from "@/lib/talent/grades";
import { currentGrade } from "@/lib/talent/history";
import { loadGradeChanges, loadTalentBasic } from "@/lib/talent/queries";
import { GoalSheetEditor, type GradeRow } from "./GoalSheetEditor";

export async function GoalSheet({
  viewer,
  subject,
  access,
  period,
  eyebrow = "GOAL SHEET",
}: {
  viewer: Actor;
  subject: { id: number; ref: MemberRef };
  access: GoalAccess;
  period: GoalPeriod;
  eyebrow?: string;
}) {
  const today = todayIso();
  const [basic, changes, stored, supervisors] = await Promise.all([
    loadTalentBasic(subject.id),
    loadGradeChanges([subject.id]),
    loadGoalSheet(subject.id, period.code),
    loadDirectSupervisors([subject.id]),
  ]);
  const r360Visible = canViewR360(viewer, subject.ref);
  const valueScore: ValueScoreView = r360Visible
    ? { visible: true, auto: (await loadAutoValueScores([subject.id], period.code)).get(subject.id) ?? null }
    : { visible: false };
  const sheet = structuredClone(stored?.data ?? createDefaultGoalSheet());
  if (!r360Visible) {
    // 直した値も 360度評価の値なので、見られない人には渡さない
    sheet.promotion.valueOverride = "";
    sheet.promotion.valueOverrideNote = "";
  }
  // 締めた期・始まっていない期は誰も書けない（代表・本人・管理者も）
  const editable = goalPeriodEditable(period, today);
  const [choices, periodRow] = await Promise.all([loadGoalLinkChoices(subject.id, period.startDate), getPeriod(period.id)]);
  const insights = await loadGoalInsights({
    viewer,
    subjectId: subject.id,
    primaryShokuseiId: basic?.primaryShokuseiId ?? null,
    period: periodRow,
    links: sheet.personal.smartGoals.map((g) => g.link),
    choices,
  });
  const grade = can(viewer, "talent.viewGrade", { memberId: subject.id }) ? currentGrade(changes, today) : null;
  const shokuseiLabel = basic ? [basic.primaryShokuseiName, ...basic.extraShokuseiNames].filter(Boolean).join("・") || "—" : "—";
  // 月給はその人の報酬が見られるときだけ渡す（今のグレードと並べると月給が分かるため）
  const gradeRows: GradeRow[] = GRADES.map((g) => ({ key: g.key, tier: g.tier, salary: access.compensation ? gradeMonthlySalary(g.key, today) : null }));
  const self = viewer.id === subject.id;
  const hireDate = basic?.hireDate ?? null;
  // 評価の対象：入社日と期の終わりの日のグレード（グレード I は対象外）。理由のグレードは見られる人にだけ出す
  const evaluation = goalEligibility({ hireDate, gradeAtPeriodEnd: currentGrade(changes, period.endDate), periodCode: period.code });
  const supervisor = supervisors.get(subject.id) ?? null;
  const firstPeriodLabel = evaluation.reason === "notYet" && evaluation.firstPeriod ? await goalPeriodLabel(evaluation.firstPeriod) : null;
  const notice = notEvaluatedNotice(evaluation, {
    gradeVisible: can(viewer, "talent.viewGrade", { memberId: subject.id }),
    hireDateText: hireDate ? formatDate(hireDate, { withYear: true }) : null,
    firstPeriodLabel,
  });

  return (
    <>
      <PageHeader
        eyebrow={eyebrow}
        title={self ? "自分の目標シート" : `${basic?.name ?? ""}の目標シート`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {period.closed ? <Badge tone="warning">締めた期</Badge> : !editable ? <Badge>まだ始まっていない期</Badge> : null}
            {!period.closed && periodRow.goalDueDate ? <span className="text-xs text-muted">入力期限 {formatDate(periodRow.goalDueDate, { withYear: true })}</span> : null}
            {stored ? <Badge tone="info">記入中</Badge> : <Badge>未記入</Badge>}
            {stored ? (
              <span className="text-xs text-muted">
                {formatDateTime(stored.updatedAt)} 更新{stored.updatedByName ? `（${stored.updatedByName}）` : ""}
              </span>
            ) : null}
          </div>
        }
      />
      {notice ? <Notice>{notice}</Notice> : null}
      {evaluation.warnings.map((w) => (
        <Notice key={w}>{ELIGIBILITY_WARNING_TEXT[w]}</Notice>
      ))}
      <section className="mb-6 grid grid-cols-4 gap-3" aria-label="表紙">
        <Fact label="名前" value={basic?.name ?? "—"} />
        <Fact label="職制" value={shokuseiLabel} />
        <Fact label="グレード" value={grade ? <GradeChip grade={grade} /> : "—"} />
        <Fact label="期" value={period.label} />
      </section>
      <GoalSheetEditor
        memberId={subject.id}
        periodCode={period.code}
        initial={sheet}
        linkChoices={editable && access.editSelf ? choices : null}
        linkViews={insights.linkViews}
        hints={insights.hints}
        perms={{ self: editable && access.editSelf, lead: editable && access.editLead, mgmt: editable && access.editMgmt }}
        valueScore={valueScore}
        evaluated={evaluation.evaluated}
        supervisorName={supervisor?.name ?? null}
        showMoney={access.compensation}
        grade={grade}
        gradeRows={gradeRows}
        salaryAsOf={formatDate(today, { withYear: true })}
        tenure={{
          point: tenurePoint(hireDate, period.endDate),
          hireDate: hireDate ? formatDate(hireDate, { withYear: true }) : null,
          asOf: formatDate(period.endDate, { withYear: true }),
        }}
      />
    </>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="mb-4 rounded-[var(--r)] bg-[var(--color-badge-warning-bg)] px-4 py-3 text-sm font-semibold text-[var(--color-badge-warning-fg)]">
      {children}
    </p>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="tabular-nums mt-1 font-display text-lg font-semibold">{value}</div>
    </div>
  );
}
