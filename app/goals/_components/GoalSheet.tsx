/**
 * 1 人分の目標シート（サーバ）。見出し（名前・職制・今のグレード・期）と 4 つの章（GoalSheetEditor）。
 * 見られるか・どの組を書けるか・円を出すかは lib/goals/access で決め、円は見られるときだけクライアントへ渡す。
 * 表紙の項目（名前・職制・グレード・期）は保存しない：名前と職制はメンバー、グレードは grade_changes、期は periods から出す。
 */
import { Badge, PageHeader } from "@/components/ui";
import { can, type Actor, type MemberRef } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import { formatDate, formatDateTime } from "@/lib/format";
import type { GoalAccess } from "@/lib/goals/access";
import { loadGoalSheet, type GoalPeriod } from "@/lib/goals/data";
import { tenurePoint } from "@/lib/goals/score";
import { createDefaultGoalSheet } from "@/lib/goals/sheet";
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
  const [basic, changes, stored] = await Promise.all([loadTalentBasic(subject.id), loadGradeChanges([subject.id]), loadGoalSheet(subject.id, period.code)]);
  const grade = can(viewer, "talent.viewGrade", { memberId: subject.id }) ? currentGrade(changes, today) : null;
  const shokuseiLabel = basic ? [basic.primaryShokuseiName, ...basic.extraShokuseiNames].filter(Boolean).join("・") || "—" : "—";
  // 月給はその人の報酬が見られるときだけ渡す（今のグレードと並べると月給が分かるため）
  const gradeRows: GradeRow[] = GRADES.map((g) => ({ key: g.key, tier: g.tier, salary: access.compensation ? gradeMonthlySalary(g.key, today) : null }));
  const self = viewer.id === subject.id;
  const hireDate = basic?.hireDate ?? null;

  return (
    <>
      <PageHeader
        eyebrow={eyebrow}
        title={self ? "自分の目標シート" : `${basic?.name ?? ""}の目標シート`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {stored ? <Badge tone="info">記入中</Badge> : <Badge>未記入</Badge>}
            {stored ? (
              <span className="text-xs text-muted">
                {formatDateTime(stored.updatedAt)} 更新{stored.updatedByName ? `（${stored.updatedByName}）` : ""}
              </span>
            ) : null}
          </div>
        }
      />
      <section className="mb-6 grid grid-cols-4 gap-3" aria-label="表紙">
        <Fact label="名前" value={basic?.name ?? "—"} />
        <Fact label="職制" value={shokuseiLabel} />
        <Fact label="グレード" value={grade ?? "—"} />
        <Fact label="期" value={period.label} />
      </section>
      <GoalSheetEditor
        memberId={subject.id}
        periodCode={period.code}
        initial={stored?.data ?? createDefaultGoalSheet()}
        perms={{ self: access.editSelf, lead: access.editLead, mgmt: access.editMgmt }}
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

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="tabular-nums mt-1 font-display text-lg font-semibold">{value}</div>
    </div>
  );
}
