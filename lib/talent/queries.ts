/**
 * タレントの読み出し（サーバ専用）。報酬・上長メモ・指標は、呼ぶ前に lib/talent/access.ts で見てよいことを確かめる。
 * ここには「見てよい人だけが呼ぶ」関数と、誰が見てもよい基本情報の関数を分けて置く。
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { TalentVisibility } from "@/db/schema";
import { handleOf, isHandleShape, isReservedHandle } from "./handle";
import { activeEmployees } from "@/lib/members/scope";

/** handle の式（lower(email の @ より前)）。lib/talent/handle.ts の handleOf と同じ切り出し方。 */
const handleExpr = sql<string>`lower(split_part(${schema.members.email}, '@', 1))`;

/**
 * /<handle> → 在籍中の社員の id。0 人・2 人以上なら null（開かない）。
 * 外部の人は人のページを持たない（Gmail の @ より前が社員と重なっても、社員のページを塞がないように数えない）。
 */
export async function findMemberIdByHandle(handle: string): Promise<number | null> {
  if (!isHandleShape(handle) || isReservedHandle(handle)) return null;
  const rows = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(and(activeEmployees(), eq(handleExpr, handle)))
    .limit(2);
  return rows.length === 1 ? rows[0].id : null;
}

/** その人のページの handle（URL として開けるときだけ）。 */
export async function pageHandleOf(memberId: number): Promise<string | null> {
  const [m] = await db.select({ email: schema.members.email }).from(schema.members).where(eq(schema.members.id, memberId)).limit(1);
  const handle = handleOf(m?.email);
  if (!handle) return null;
  return (await findMemberIdByHandle(handle)) === memberId ? handle : null;
}

/** 社員全員の handle（一覧のリンク用。同じ handle が 2 人以上いれば、どちらにも出さない。外部の人はページが無いので入れない）。 */
export async function loadPageHandles(): Promise<Map<number, string>> {
  const rows = await db
    .select({ id: schema.members.id, email: schema.members.email })
    .from(schema.members)
    .where(activeEmployees());
  const count = new Map<string, number>();
  const pairs = rows.map((r) => [r.id, handleOf(r.email)] as const);
  for (const [, h] of pairs) if (h) count.set(h, (count.get(h) ?? 0) + 1);
  return new Map(
    pairs.filter((p): p is readonly [number, string] => p[1] !== null && count.get(p[1]) === 1 && !isReservedHandle(p[1])).map(([id, h]) => [id, h]),
  );
}

// ─── 基本情報（全員が見てよい） ──────────────────────────────────────

/** 三人組を出すための在籍中の社員（名前・主な職制。人のページを見られる人なら誰でも見てよい情報だけ。外部の人は入れない）。 */
export async function loadTrioMembers() {
  return db
    .select({
      id: schema.members.id,
      name: schema.members.name,
      primaryShokuseiName: schema.shokusei.name,
    })
    .from(schema.members)
    .leftJoin(schema.shokusei, eq(schema.shokusei.id, schema.members.primaryShokuseiId))
    .where(activeEmployees())
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
}

export type TalentBasic = {
  id: number;
  name: string;
  primaryShokuseiId: number | null;
  primaryShokuseiName: string | null;
  extraShokuseiNames: string[];
  hireDate: string | null;
  /** MBTI は基本情報（見られる人は全員）。INTJ / INTJ-A の形。 */
  mbti: string | null;
};

export async function loadTalentBasic(memberId: number): Promise<TalentBasic | null> {
  const [m] = await db
    .select({
      id: schema.members.id,
      name: schema.members.name,
      hireDate: schema.members.hireDate,
      mbti: schema.members.mbti,
      primaryShokuseiId: schema.members.primaryShokuseiId,
      primaryShokuseiName: schema.shokusei.name,
    })
    .from(schema.members)
    .leftJoin(schema.shokusei, eq(schema.shokusei.id, schema.members.primaryShokuseiId))
    .where(eq(schema.members.id, memberId))
    .limit(1);
  if (!m) return null;
  const extra = await db
    .select({ name: schema.shokusei.name })
    .from(schema.memberShokusei)
    .innerJoin(schema.shokusei, eq(schema.shokusei.id, schema.memberShokusei.shokuseiId))
    .where(eq(schema.memberShokusei.memberId, memberId))
    .orderBy(asc(schema.shokusei.sortOrder));
  return { ...m, extraShokuseiNames: extra.map((e) => e.name).filter((n) => n !== m.primaryShokuseiName) };
}

/**
 * グレードの履歴（日付とグレードだけ）。現グレードは基本情報なので誰が見ても使うが、
 * 履歴そのもの（前回の昇降格・メモ）を画面に出すのは detail のときだけ（呼び出し側）。
 */
export async function loadGradeChanges(memberIds: readonly number[]) {
  if (memberIds.length === 0) return [];
  return db
    .select({ memberId: schema.gradeChanges.memberId, effectiveOn: schema.gradeChanges.effectiveOn, grade: schema.gradeChanges.grade })
    .from(schema.gradeChanges)
    .where(inArray(schema.gradeChanges.memberId, [...memberIds]))
    .orderBy(asc(schema.gradeChanges.effectiveOn));
}

/** メンバー一覧（/people）。社員だけ（外部の人は入れない）。 */
export async function loadPeople() {
  return db
    .select({
      id: schema.members.id,
      name: schema.members.name,
      hireDate: schema.members.hireDate,
      primaryShokuseiName: schema.shokusei.name,
    })
    .from(schema.members)
    .leftJoin(schema.shokusei, eq(schema.shokusei.id, schema.members.primaryShokuseiId))
    .where(activeEmployees())
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
}

/**
 * 職制の所属メンバー（職制 DB の「メンバー」タブ）。主な職制がこの職制の人を先に、兼務の人を後に並べる。
 * 出すのは全員が見てよい基本情報だけ（名前・役割・上長・入社日。グレードは呼ぶ側が loadGradeChanges で足す）。
 */
export async function loadShokuseiMembers(shokuseiId: number) {
  const extra = await db
    .select({ memberId: schema.memberShokusei.memberId })
    .from(schema.memberShokusei)
    .where(eq(schema.memberShokusei.shokuseiId, shokuseiId));
  const extraIds = extra.map((e) => e.memberId);
  const rows = await db
    .select({
      id: schema.members.id,
      name: schema.members.name,
      role: schema.members.role,
      hireDate: schema.members.hireDate,
      primaryShokuseiId: schema.members.primaryShokuseiId,
      leadMemberId: schema.members.leadMemberId,
    })
    .from(schema.members)
    .where(
      and(
        activeEmployees(),
        extraIds.length > 0
          ? or(eq(schema.members.primaryShokuseiId, shokuseiId), inArray(schema.members.id, extraIds))
          : eq(schema.members.primaryShokuseiId, shokuseiId),
      ),
    )
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
  const leadIds = [...new Set(rows.map((r) => r.leadMemberId).filter((id): id is number => id !== null))];
  const leads = leadIds.length > 0 ? await db.select({ id: schema.members.id, name: schema.members.name }).from(schema.members).where(inArray(schema.members.id, leadIds)) : [];
  const withKind = rows.map((r) => ({
    ...r,
    kind: r.primaryShokuseiId === shokuseiId ? ("primary" as const) : ("extra" as const),
    leadName: leads.find((l) => l.id === r.leadMemberId)?.name ?? null,
  }));
  return [...withKind.filter((r) => r.kind === "primary"), ...withKind.filter((r) => r.kind === "extra")];
}

// ─── 詳細（detail のときだけ呼ぶ） ───────────────────────────────────

/** グレードの履歴（メモ・id つき）。detail のときだけ。 */
export async function loadGradeHistoryDetail(memberId: number) {
  return db
    .select({ id: schema.gradeChanges.id, effectiveOn: schema.gradeChanges.effectiveOn, grade: schema.gradeChanges.grade, note: schema.gradeChanges.note })
    .from(schema.gradeChanges)
    .where(eq(schema.gradeChanges.memberId, memberId))
    .orderBy(desc(schema.gradeChanges.effectiveOn));
}

/** 生年月日（年齢）。detail のときだけ。MBTI は基本情報（loadTalentBasic）。 */
export async function loadPersonalDetail(memberId: number): Promise<{ birthDate: string | null }> {
  const [m] = await db
    .select({ birthDate: schema.members.birthDate })
    .from(schema.members)
    .where(eq(schema.members.id, memberId))
    .limit(1);
  return m ?? { birthDate: null };
}

/** 報酬の履歴。detail のときだけ。 */
export async function loadCompensation(memberId: number) {
  return db
    .select({
      id: schema.compensationRecords.id,
      effectiveOn: schema.compensationRecords.effectiveOn,
      monthlySalary: schema.compensationRecords.monthlySalary,
      annualSalary: schema.compensationRecords.annualSalary,
      lastBonus: schema.compensationRecords.lastBonus,
      note: schema.compensationRecords.note,
    })
    .from(schema.compensationRecords)
    .where(eq(schema.compensationRecords.memberId, memberId))
    .orderBy(desc(schema.compensationRecords.effectiveOn));
}

// ─── 指標（見てよい visibility だけ） ────────────────────────────────

export async function loadMetricDefinitions(opts: { includeArchived?: boolean } = {}) {
  const q = db.select().from(schema.talentMetrics);
  const rows = opts.includeArchived ? await q : await q.where(isNull(schema.talentMetrics.archivedAt));
  return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}

/** 指標ごとの値の件数（管理 → タレントの定義の表）。人ごとの値は読まない。 */
export async function countMetricValues(): Promise<Map<number, number>> {
  const rows = await db
    .select({ metricId: schema.talentMetricValues.metricId, n: sql<number>`count(*)::int` })
    .from(schema.talentMetricValues)
    .groupBy(schema.talentMetricValues.metricId);
  return new Map(rows.map((r) => [r.metricId, r.n]));
}

/** levels（lib/talent/metrics.ts の visibleLevels）に入る指標と、その人の値。levels が空なら何も読まない。 */
export async function loadMetricsFor(memberId: number, levels: readonly TalentVisibility[]) {
  if (levels.length === 0) return { metrics: [], values: [] };
  const metrics = (await loadMetricDefinitions()).filter((m) => levels.includes(m.visibility));
  if (metrics.length === 0) return { metrics, values: [] };
  const values = await db
    .select({
      id: schema.talentMetricValues.id,
      metricId: schema.talentMetricValues.metricId,
      periodKey: schema.talentMetricValues.periodKey,
      value: schema.talentMetricValues.value,
      total: schema.talentMetricValues.total,
      note: schema.talentMetricValues.note,
    })
    .from(schema.talentMetricValues)
    .where(
      and(
        eq(schema.talentMetricValues.memberId, memberId),
        inArray(
          schema.talentMetricValues.metricId,
          metrics.map((m) => m.id),
        ),
      ),
    )
    .orderBy(desc(schema.talentMetricValues.periodKey));
  return { metrics, values: values.map((v) => ({ ...v, value: Number(v.value), total: v.total === null ? null : Number(v.total) })) };
}

// ─── 上長メモ（notes のときだけ呼ぶ） ─────────────────────────────────

export async function loadLeadNotes(memberId: number) {
  return db
    .select({
      id: schema.leadNotes.id,
      authorId: schema.leadNotes.authorId,
      authorName: schema.members.name,
      occurredOn: schema.leadNotes.occurredOn,
      scene: schema.leadNotes.scene,
      fact: schema.leadNotes.fact,
    })
    .from(schema.leadNotes)
    .innerJoin(schema.members, eq(schema.members.id, schema.leadNotes.authorId))
    .where(eq(schema.leadNotes.memberId, memberId))
    .orderBy(desc(schema.leadNotes.occurredOn), desc(schema.leadNotes.id));
}

/** 手当の履歴（新しい順）。報酬と同じく talent.viewCompensation（lib/talent/access の compensation）のときだけ呼ぶ。 */
export async function loadAllowances(memberId: number) {
  return db
    .select({
      id: schema.memberAllowances.id,
      effectiveOn: schema.memberAllowances.effectiveOn,
      dcMonthly: schema.memberAllowances.dcMonthly,
      housingMonthly: schema.memberAllowances.housingMonthly,
      commuteMonthly: schema.memberAllowances.commuteMonthly,
    })
    .from(schema.memberAllowances)
    .where(eq(schema.memberAllowances.memberId, memberId))
    .orderBy(desc(schema.memberAllowances.effectiveOn));
}

/** 人ごとのツールの履歴（名前順・新しい順）。手当と同じく talent.viewCompensation のときだけ呼ぶ。 */
export async function loadMemberTools(memberId: number) {
  return db
    .select({
      id: schema.memberTools.id,
      name: schema.memberTools.name,
      effectiveOn: schema.memberTools.effectiveOn,
      monthlyAmount: schema.memberTools.monthlyAmount,
    })
    .from(schema.memberTools)
    .where(eq(schema.memberTools.memberId, memberId))
    .orderBy(asc(schema.memberTools.name), desc(schema.memberTools.effectiveOn));
}
