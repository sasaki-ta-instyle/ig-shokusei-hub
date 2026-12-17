/**
 * 目標シートの「つなぐ先」と「採点の目安」を DB から集める（サーバ専用）。どれも保存せず、開くたびに今の数字から出す。
 * - 選べるつなぐ先：本人（シートの持ち主）の役割・職制・プロジェクトから（lib/goals/links.ts の goalLinkChoices）
 * - つないだ先の数字・目安：見ている人の権限で出し分ける。円は cost.viewTotal（職制 PL なら { shokuseiId, ownerMemberId: null }）の人だけ。
 *   割合（前年同期比・KPI 達成率）と達成 / 未達はシートを見られる人に出す
 * PL はシート 1 回の表示で職制ごとに 1 回だけ計算し、時給の表（loadWageLookup）も 1 回だけ読む。
 */
import "server-only";
import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { can, type Actor } from "@/lib/authz";
import { kpiBreakdown, planResult } from "@/lib/pl";
import { getShokuseiMonthly, getShokuseiPl, loadWageLookup, type PeriodRow } from "@/lib/pl/queries";
import { getPlanSnapshot } from "@/app/pl/_lib/context";
import { loadProject, refOf } from "@/app/p/_lib/data";
import { goalLinkChoices, isGoalLeader, linkAllowed, type GoalHints, type GoalLinkView, type LinkChoices } from "./links";
import { growthBand, growthPct, planAchievement, type PlanAchievement } from "./score";
import type { GoalLink } from "./sheet";

/** 本人が選べるつなぐ先。 */
export async function loadGoalLinkChoices(subjectId: number, periodStart: string): Promise<LinkChoices> {
  const [member] = await db
    .select({ role: schema.members.role, primaryShokuseiId: schema.members.primaryShokuseiId })
    .from(schema.members)
    .where(eq(schema.members.id, subjectId))
    .limit(1);
  if (!member) return { shokusei: [], projects: [] };
  const [subs, extra, memberOf] = await Promise.all([
    db.select({ id: schema.members.id }).from(schema.members).where(and(eq(schema.members.leadMemberId, subjectId), isNull(schema.members.archivedAt))).limit(1),
    db.select({ shokuseiId: schema.memberShokusei.shokuseiId }).from(schema.memberShokusei).where(eq(schema.memberShokusei.memberId, subjectId)),
    db.select({ projectId: schema.projectMembers.projectId }).from(schema.projectMembers).where(eq(schema.projectMembers.memberId, subjectId)),
  ]);
  const shokuseiIds = [...new Set([...(member.primaryShokuseiId !== null ? [member.primaryShokuseiId] : []), ...extra.map((e) => e.shokuseiId)])];
  const memberProjectIds = memberOf.map((m) => m.projectId);
  const [shokuseiRows, projectRows] = await Promise.all([
    shokuseiIds.length > 0
      ? db
          .select({ id: schema.shokusei.id, name: schema.shokusei.name, archivedAt: schema.shokusei.archivedAt, sortOrder: schema.shokusei.sortOrder })
          .from(schema.shokusei)
          .where(inArray(schema.shokusei.id, shokuseiIds))
      : Promise.resolve([]),
    db
      .select({
        id: schema.projects.id,
        name: schema.projects.name,
        status: schema.projects.status,
        archivedAt: schema.projects.archivedAt,
        endDate: schema.projects.endDate,
        ownerMemberId: schema.projects.ownerMemberId,
        sortOrder: schema.projects.sortOrder,
      })
      .from(schema.projects)
      .where(
        or(eq(schema.projects.ownerMemberId, subjectId), memberProjectIds.length > 0 ? inArray(schema.projects.id, memberProjectIds) : sql`false`),
      ),
  ]);
  return goalLinkChoices({
    subjectId,
    leader: isGoalLeader(member.role, subs.length > 0),
    shokusei: shokuseiRows
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
      .map((s) => ({ id: s.id, name: s.name, archived: s.archivedAt !== null })),
    projects: projectRows
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
      .map((p) => ({ ...p, memberIds: memberProjectIds.includes(p.id) ? [subjectId] : [] })),
    periodStart,
  });
}

type ShokuseiNumbers = {
  name: string;
  achievement: PlanAchievement;
  growthPct: number | null;
  planProfit: number | null;
  actualProfit: number;
  currentHalfProfit: number | null;
  lastYearProfit: number | null;
};

/**
 * 目標シート 1 枚分の、つないだ先の数字と採点の目安。
 * links = 保存されているつなぐ先（行の順）。choices = 本人が今選べるもの（selectable の判定に使う）。
 */
export async function loadGoalInsights(input: {
  viewer: Actor;
  subjectId: number;
  primaryShokuseiId: number | null;
  period: PeriodRow;
  links: readonly GoalLink[];
  choices: LinkChoices;
}): Promise<{ linkViews: GoalLinkView[]; hints: GoalHints }> {
  const { viewer, period } = input;
  const shokuseiIds = new Set<number>();
  if (input.primaryShokuseiId !== null) shokuseiIds.add(input.primaryShokuseiId);
  for (const l of input.links) if (l?.kind === "shokusei") shokuseiIds.add(l.shokuseiId);

  const wageOf = shokuseiIds.size > 0 ? await loadWageLookup() : null;
  const shokuseiNames = new Map(
    shokuseiIds.size > 0
      ? (await db.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei).where(inArray(schema.shokusei.id, [...shokuseiIds]))).map(
          (s) => [s.id, s.name],
        )
      : [],
  );

  // 職制ごとに PL を 1 回だけ出す（主の職制と、つないだ職制 PL が同じなら使い回す）
  const numbers = new Map<number, ShokuseiNumbers>();
  await Promise.all(
    [...shokuseiIds].map(async (id) => {
      const name = shokuseiNames.get(id);
      if (name === undefined || wageOf === null) return;
      const result = await getShokuseiPl(id, period.id, { wageOf });
      const [plan, monthly] = await Promise.all([getPlanSnapshot(id, period.id), getShokuseiMonthly(id, period, result)]);
      const planProfit = plan?.snapshot ? planResult(plan.snapshot).profit : null;
      const currentHalfProfit = monthly ? monthly.half.actual.profit : null;
      const lastYearProfit = monthly?.half.lastYear ? monthly.half.lastYear.profit : null;
      numbers.set(id, {
        name,
        achievement: planAchievement(planProfit, result.actual.profit),
        growthPct: currentHalfProfit === null ? null : growthPct(currentHalfProfit, lastYearProfit),
        planProfit,
        actualProfit: result.actual.profit,
        currentHalfProfit,
        lastYearProfit,
      });
    }),
  );
  const yenOk = (shokuseiId: number) => can(viewer, "cost.viewTotal", { shokuseiId, ownerMemberId: null });

  // プロジェクト（つないだものだけ）
  const projectIds = [...new Set(input.links.flatMap((l) => (l?.kind === "project" ? [l.projectId] : [])))];
  const [projects, taskRows] = await Promise.all([
    Promise.all(projectIds.map((id) => loadProject(id))),
    projectIds.length > 0
      ? db
          .select({
            projectId: schema.tasks.projectId,
            kpi: schema.tasks.kpi,
            judgement: schema.tasks.judgement,
            status: schema.tasks.status,
            estimatedHours: schema.tasks.estimatedHours,
          })
          .from(schema.tasks)
          .where(inArray(schema.tasks.projectId, projectIds))
      : Promise.resolve([]),
  ]);
  const projectById = new Map(projects.flatMap((p) => (p ? [[p.id, p] as const] : [])));

  const linkViews: GoalLinkView[] = input.links.map((link): GoalLinkView => {
    if (link === null) return { kind: "none" };
    const selectable = linkAllowed(link, input.choices);
    if (link.kind === "shokusei") {
      const n = numbers.get(link.shokuseiId);
      if (!n) return { kind: "missing", selectable };
      const yen = yenOk(link.shokuseiId);
      return {
        kind: "shokusei",
        selectable,
        name: n.name,
        achievement: n.achievement,
        growthPct: n.growthPct,
        planProfit: yen ? n.planProfit : null,
        actualProfit: yen ? n.actualProfit : null,
      };
    }
    const p = projectById.get(link.projectId);
    if (!p) return { kind: "missing", selectable };
    const canOpen = can(viewer, "project.view", refOf(p));
    if (!canOpen && p.isPrivate) return { kind: "hiddenProject", selectable };
    const kpi = kpiBreakdown(
      taskRows
        .filter((t) => t.projectId === p.id)
        .map((t) => ({ kpi: t.kpi, judgement: t.judgement, status: t.status, estimatedHours: t.estimatedHours === null ? null : Number(t.estimatedHours) })),
    );
    return {
      kind: "project",
      selectable,
      id: p.id,
      name: p.name,
      canOpen,
      kgi: p.kgi,
      kgiResult: p.kgiResult,
      kpiRate: kpi.achievementRate,
      kpiJudged: kpi.judged,
    };
  });

  // 目安
  const primary = input.primaryShokuseiId !== null ? numbers.get(input.primaryShokuseiId) : undefined;
  const primaryYen = input.primaryShokuseiId !== null && yenOk(input.primaryShokuseiId);
  const hints: GoalHints = {
    shokuseiName: primary?.name ?? null,
    growth: primary
      ? {
          pct: primary.growthPct,
          band: growthBand(primary.growthPct),
          currentProfit: primaryYen ? primary.currentHalfProfit : null,
          lastYearProfit: primaryYen ? primary.lastYearProfit : null,
        }
      : null,
    deptKpi: primary
      ? { achievement: primary.achievement, planProfit: primaryYen ? primary.planProfit : null, actualProfit: primaryYen ? primary.actualProfit : null }
      : null,
    personalKpi: await personalKpi(input.subjectId, period),
  };
  return { linkViews, hints };
}

/** ④ 個人KPI達成度の目安：本人が担当で、開始か締め切りが期内のタスク（台帳と同じ選び方）の KPI 達成率。 */
async function personalKpi(memberId: number, period: PeriodRow): Promise<GoalHints["personalKpi"]> {
  const inPeriod = (col: typeof schema.tasks.dueDate | typeof schema.tasks.startDate) => and(gte(col, period.startDate), lte(col, period.endDate));
  const rows = await db
    .select({ kpi: schema.tasks.kpi, judgement: schema.tasks.judgement, status: schema.tasks.status, estimatedHours: schema.tasks.estimatedHours })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.assigneeMemberId, memberId), or(inPeriod(schema.tasks.dueDate), inPeriod(schema.tasks.startDate))));
  const k = kpiBreakdown(rows.map((t) => ({ ...t, estimatedHours: t.estimatedHours === null ? null : Number(t.estimatedHours) })));
  return { rate: k.achievementRate, judged: k.judged };
}
