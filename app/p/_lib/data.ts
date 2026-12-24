/**
 * 段階 2（職制 DB・プロジェクト・ガント・カレンダー）の読み込み（サーバ専用）。
 * 閲覧の可否は必ず can(actor, "project.view", …) で絞ってから返す（非公開を一覧・ガント・カレンダーに漏らさない）。
 */
import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { can, type Actor, type ProjectRef } from "@/lib/authz";
import type { ProjectStatus } from "@/lib/status";
import { parentTasks, requesterShokuseiSql } from "@/lib/pl/queries";
import { projectHoursSummary, type ProjectHoursSummary } from "@/lib/pl";

export type ProjectRow = typeof schema.projects.$inferSelect;
export type TaskRow = typeof schema.tasks.$inferSelect;
export type ProjectWithMembers = ProjectRow & { memberIds: number[]; taskAssigneeIds: number[]; orderReceiverShokuseiIds: number[] };

/**
 * isExternal：外部の人（members.is_external）。職制（shokuseiIds）は持たないので、職制の人の候補（主・受けたオーダーの担当・代行の負担）には入らない。
 * externalShokuseiIds：外部の人が見てよい職制DB（external_access）。プロジェクトのメンバー・自職制のタスクの担当の候補に、この職制のプロジェクトでだけ出す（memberChoicesFor）。
 */
export type MemberLite = {
  id: number;
  name: string;
  role: (typeof schema.members.$inferSelect)["role"];
  shokuseiIds: number[];
  leadMemberId: number | null;
  isExternal: boolean;
  externalShokuseiIds: number[];
};

/**
 * プロジェクトのメンバー・タスクの担当の選択肢：社員全員と、見てよい職制DB にこのプロジェクトの職制がある外部の人（「外部」を付ける）。
 * 今付いている人（keepIds）は外部の人でも残す（表示が消えないように）。
 */
export function memberChoicesFor(members: readonly MemberLite[], shokuseiId: number, keepIds: readonly number[] = []) {
  return members
    .filter((m) => !m.isExternal || m.externalShokuseiIds.includes(shokuseiId) || keepIds.includes(m.id))
    .map((m) => ({ id: m.id, name: m.name, shokuseiIds: m.shokuseiIds, external: m.isExternal }));
}
/** color：shokusei.color（"default" は色なし。lib/org/colors.ts）。 */
export type ShokuseiLite = { id: number; code: string; name: string; color: string };
export type CompanyLite = { id: number; name: string };
/** ブランド・プロジェクト。archived はアーカイブ済み（選択肢には出さないが、付いている名前は出す）。 */
export type BrandLite = { id: number; companyId: number; name: string; archived: boolean };

export function refOf(p: {
  shokuseiId: number;
  isPrivate: boolean;
  memberIds: readonly number[];
  taskAssigneeIds: readonly number[];
  orderReceiverShokuseiIds: readonly number[];
}): ProjectRef {
  return {
    shokuseiId: p.shokuseiId,
    isPrivate: p.isPrivate,
    memberIds: p.memberIds,
    taskAssigneeIds: p.taskAssigneeIds,
    orderReceiverShokuseiIds: p.orderReceiverShokuseiIds,
  };
}

/** アーカイブしていない職制・会社・メンバー（メンバーは職制＝主＋兼務つき）と、ブランド（アーカイブも含む。archived で見分ける）。 */
export async function loadMasters(): Promise<{
  shokusei: ShokuseiLite[];
  companies: CompanyLite[];
  brands: BrandLite[];
  members: MemberLite[];
}> {
  const [shokusei, companies, brands, members, extra, externalAccess] = await Promise.all([
    db
      .select({ id: schema.shokusei.id, code: schema.shokusei.code, name: schema.shokusei.name, color: schema.shokusei.color })
      .from(schema.shokusei)
      .where(isNull(schema.shokusei.archivedAt))
      .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    db
      .select({ id: schema.companies.id, name: schema.companies.name })
      .from(schema.companies)
      .where(isNull(schema.companies.archivedAt))
      .orderBy(asc(schema.companies.sortOrder), asc(schema.companies.id)),
    db
      .select({
        id: schema.brands.id,
        companyId: schema.brands.companyId,
        name: schema.brands.name,
        archivedAt: schema.brands.archivedAt,
      })
      .from(schema.brands)
      .orderBy(asc(schema.brands.sortOrder), asc(schema.brands.id)),
    db
      .select({
        id: schema.members.id,
        name: schema.members.name,
        role: schema.members.role,
        primaryShokuseiId: schema.members.primaryShokuseiId,
        leadMemberId: schema.members.leadMemberId,
        isExternal: schema.members.isExternal,
      })
      .from(schema.members)
      .where(isNull(schema.members.archivedAt))
      .orderBy(asc(schema.members.sortOrder), asc(schema.members.id)),
    db.select().from(schema.memberShokusei),
    db
      .select({ memberId: schema.externalAccess.memberId, shokuseiId: schema.externalAccess.shokuseiId })
      .from(schema.externalAccess)
      .where(isNotNull(schema.externalAccess.shokuseiId)),
  ]);
  return {
    shokusei,
    companies,
    brands: brands.map((b) => ({ id: b.id, companyId: b.companyId, name: b.name, archived: b.archivedAt !== null })),
    members: members.map((m) => {
      const ids = new Set<number>(extra.filter((e) => e.memberId === m.id).map((e) => e.shokuseiId));
      if (m.primaryShokuseiId !== null) ids.add(m.primaryShokuseiId);
      return {
        id: m.id,
        name: m.name,
        role: m.role,
        // 外部の人は職制を持たない（DB でも止めているが、読み違えても職制の人の候補に入らないように空にする）
        shokuseiIds: m.isExternal ? [] : [...ids],
        leadMemberId: m.leadMemberId,
        isExternal: m.isExternal,
        externalShokuseiIds: m.isExternal ? externalAccess.filter((a) => a.memberId === m.id).map((a) => a.shokuseiId!) : [],
      };
    }),
  };
}

async function attachMembers(rows: ProjectRow[]): Promise<ProjectWithMembers[]> {
  if (rows.length === 0) return [];
  const pm = await db
    .select()
    .from(schema.projectMembers)
    .where(
      inArray(
        schema.projectMembers.projectId,
        rows.map((r) => r.id),
      ),
    );
  const ids = rows.map((r) => r.id);
  const { assignees, receivers } = await loadTaskRefs(ids);
  return rows.map((r) => ({
    ...r,
    memberIds: pm.filter((x) => x.projectId === r.id).map((x) => x.memberId),
    taskAssigneeIds: assignees.get(r.id) ?? [],
    orderReceiverShokuseiIds: (receivers.get(r.id) ?? []).filter((sid) => sid !== r.shokuseiId),
  }));
}

/**
 * プロジェクトごとのタスク担当者 id と、オーダーの受け手職制 id（どちらも重複なし）。
 * 権限の判定（ProjectRef.taskAssigneeIds / orderReceiverShokuseiIds）に使う。中止したオーダーの受け手も含める（経緯を見られるように）。
 */
export async function loadTaskRefs(
  projectIds: readonly number[],
): Promise<{ assignees: Map<number, number[]>; receivers: Map<number, number[]> }> {
  const assignees = new Map<number, number[]>();
  const receivers = new Map<number, number[]>();
  if (projectIds.length === 0) return { assignees, receivers };
  const rows = await db
    .select({
      projectId: schema.tasks.projectId,
      memberId: schema.tasks.assigneeMemberId,
      receiverShokuseiId: schema.tasks.receiverShokuseiId,
    })
    .from(schema.tasks)
    .where(inArray(schema.tasks.projectId, [...projectIds]));
  const push = (m: Map<number, number[]>, k: number, v: number) => {
    const l = m.get(k);
    if (!l) m.set(k, [v]);
    else if (!l.includes(v)) l.push(v);
  };
  for (const r of rows) {
    if (r.memberId !== null) push(assignees, r.projectId, r.memberId);
    if (r.receiverShokuseiId !== null) push(receivers, r.projectId, r.receiverShokuseiId);
  }
  return { assignees, receivers };
}

/** 1 件（見られるかは呼ぶ側で can を通す）。無ければ null。 */
export async function loadProject(id: number): Promise<ProjectWithMembers | null> {
  const [row] = await db.select().from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
  if (!row) return null;
  const [p] = await attachMembers([row]);
  return p;
}

export type ProjectFilter = {
  shokuseiId?: number | null;
  companyId?: number | null;
  memberId?: number | null;
  /** null = アーカイブ以外（既定）、"all" = すべて、配列 = その状態だけ。 */
  statuses?: readonly ProjectStatus[] | "all" | null;
};

/** 見られるプロジェクトだけ（絞り込みつき）。並びは職制 → 並び順 → 終了日。 */
export async function loadVisibleProjects(actor: Actor, filter: ProjectFilter = {}): Promise<ProjectWithMembers[]> {
  const conds = [];
  if (filter.shokuseiId) conds.push(eq(schema.projects.shokuseiId, filter.shokuseiId));
  if (filter.companyId) conds.push(eq(schema.projects.companyId, filter.companyId));
  const rows = await db
    .select()
    .from(schema.projects)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(schema.projects.shokuseiId), asc(schema.projects.sortOrder), asc(schema.projects.endDate), asc(schema.projects.id));
  const statuses = filter.statuses ?? null;
  const withMembers = await attachMembers(
    rows.filter((r) =>
      statuses === "all" ? true : statuses === null ? r.status !== "archived" : statuses.includes(r.status),
    ),
  );
  return withMembers.filter(
    (p) => can(actor, "project.view", refOf(p)) && (filter.memberId ? p.memberIds.includes(filter.memberId) : true),
  );
}

export async function loadTasks(projectIds: readonly number[]): Promise<TaskRow[]> {
  if (projectIds.length === 0) return [];
  return db
    .select()
    .from(schema.tasks)
    .where(inArray(schema.tasks.projectId, [...projectIds]))
    .orderBy(asc(schema.tasks.projectId), asc(schema.tasks.sortOrder), asc(schema.tasks.id));
}

/**
 * 社内外注の単価（職制 → 今の期の単価）。社内外注の合意金額の初期値（見込み時間 × 単価）にだけ使う。
 * 人件費は実際の給与から出す時給（lib/pl/queries の loadWageLookup）で数え、この単価は使わない。
 */
export async function loadOrderRates(): Promise<Record<number, number>> {
  const [periods, rates] = await Promise.all([
    db.select().from(schema.periods).orderBy(asc(schema.periods.startDate)),
    db.select().from(schema.shokuseiRates),
  ]);
  const current = periods.find((p) => p.isCurrent) ?? periods[periods.length - 1] ?? null;
  const out: Record<number, number> = {};
  if (current) {
    for (const r of rates) if (r.periodId === current.id) out[r.shokuseiId] = r.hourlyRate;
  }
  return out;
}

/** プロジェクトのログ（タスクに付いたもの・付いていないもの両方）。 */
export async function loadProjectLogs(projectId: number) {
  const rows = await db
    .select({
      taskId: schema.workLogs.taskId,
      memberId: schema.workLogs.memberId,
      shokuseiId: schema.workLogs.shokuseiId,
      weekStart: schema.workLogs.weekStart,
      hours: schema.workLogs.hours,
      overtimeHours: schema.workLogs.overtimeHours,
      approvedAt: schema.workLogs.approvedAt,
    })
    .from(schema.workLogs)
    .where(eq(schema.workLogs.projectId, projectId));
  return rows.map((r) => ({
    taskId: r.taskId,
    memberId: r.memberId,
    shokuseiId: r.shokuseiId,
    weekStart: r.weekStart,
    hours: Number(r.hours),
    overtimeHours: Number(r.overtimeHours),
    approved: r.approvedAt !== null,
  }));
}

export async function loadMeetings(projectIds: readonly number[]) {
  if (projectIds.length === 0) return [];
  return db
    .select()
    .from(schema.meetings)
    .where(inArray(schema.meetings.projectId, [...projectIds]))
    .orderBy(asc(schema.meetings.heldAt));
}

/**
 * 受けたオーダー：受け手がこの職制で、依頼元が別の職制のタスク。見られるプロジェクトのものだけ。
 * 依頼元はプロジェクトの職制、再依頼なら親タスクの受け手（requesterShokuseiId）。
 */
export async function loadReceivedOrders(actor: Actor, shokuseiId: number) {
  const rows = await db
    .select({ task: schema.tasks, project: schema.projects, requesterShokuseiId: requesterShokuseiSql })
    .from(schema.tasks)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.tasks.projectId))
    .leftJoin(parentTasks, eq(parentTasks.id, schema.tasks.parentTaskId))
    .where(eq(schema.tasks.receiverShokuseiId, shokuseiId))
    .orderBy(asc(schema.tasks.dueDate), asc(schema.tasks.id));
  const others = rows.filter((r) => r.requesterShokuseiId !== shokuseiId);
  const projects = await attachMembers([...new Map(others.map((r) => [r.project.id, r.project])).values()]);
  const visible = new Set(projects.filter((p) => can(actor, "project.view", refOf(p))).map((p) => p.id));
  return others.filter((r) => visible.has(r.project.id));
}

/** 検索パラメータの 1 値（配列なら先頭）。 */
export function param(sp: Record<string, string | string[] | undefined>, key: string): string | null {
  const v = sp[key];
  if (typeof v === "string") return v;
  if (Array.isArray(v) && typeof v[0] === "string") return v[0];
  return null;
}

/** 正の整数の id。それ以外は null。 */
export function idParam(v: string | null): number | null {
  return v && /^\d{1,9}$/.test(v) && Number(v) > 0 ? Number(v) : null;
}

/**
 * プロジェクトごとの時間と予算（予算時間・使った時間・消化率・残業比率・KPI 達成）。職制 DB の表に使う。
 * 時間だけで円は出さない（円は権限で出し分けるのでプロジェクトのページで）。
 */
export async function loadProjectHoursSummaries(projects: readonly { id: number; budgetHours: string | null }[]): Promise<Map<number, ProjectHoursSummary>> {
  const out = new Map<number, ProjectHoursSummary>();
  if (projects.length === 0) return out;
  const ids = projects.map((p) => p.id);
  const [logs, tasks] = await Promise.all([
    db
      .select({
        projectId: schema.workLogs.projectId,
        hours: schema.workLogs.hours,
        overtimeHours: schema.workLogs.overtimeHours,
        approvedAt: schema.workLogs.approvedAt,
      })
      .from(schema.workLogs)
      .where(inArray(schema.workLogs.projectId, ids)),
    db
      .select({
        projectId: schema.tasks.projectId,
        kpi: schema.tasks.kpi,
        judgement: schema.tasks.judgement,
        status: schema.tasks.status,
        estimatedHours: schema.tasks.estimatedHours,
      })
      .from(schema.tasks)
      .where(inArray(schema.tasks.projectId, ids)),
  ]);
  for (const p of projects) {
    out.set(
      p.id,
      projectHoursSummary({
        budgetHours: p.budgetHours === null ? null : Number(p.budgetHours),
        logs: logs
          .filter((l) => l.projectId === p.id)
          .map((l) => ({ hours: Number(l.hours), overtimeHours: Number(l.overtimeHours), approved: l.approvedAt !== null })),
        tasks: tasks
          .filter((t) => t.projectId === p.id)
          .map((t) => ({ kpi: t.kpi, judgement: t.judgement, status: t.status, estimatedHours: t.estimatedHours === null ? null : Number(t.estimatedHours) })),
      }),
    );
  }
  return out;
}
