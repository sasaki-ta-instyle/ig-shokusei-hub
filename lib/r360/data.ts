/**
 * 360度評価の読み書き（サーバ専用）。計算は lib/r360/score.ts、割り当ての決め方は lib/r360/plan.ts、
 * 誰が何をしてよいかは lib/authz の r360.*（lib/talent/access の canViewR360 / canAnswerR360 / canAdminR360）。
 * 書き込みは条件を SQL に入れて行う（評価者本人・未提出・期が回答中のときだけ書ける）。呼ぶ側の権限確認とは別の最後の守り。
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { R360AssignmentKind, R360CycleStatus } from "@/db/schema";
import { planAssignments } from "./plan";
import { QUESTION_COUNT } from "./questions";
import { round1, summarize, toSheet, type ResultSummary } from "./score";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Q = typeof db | Tx;

/** 期の状態が合わない・指標が無いなど、利用者に理由を返して止める失敗。 */
export class R360Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "R360Error";
  }
}

/** 締めたときに書くタレント指標のキー。定義は spec §2（自動では作らない）。 */
export const REVIEW_METRIC_KEY = "review_360";

export type R360Cycle = typeof schema.r360Cycles.$inferSelect;

// ─── 期 ─────────────────────────────────────────────────────────────

export async function listCycles(): Promise<R360Cycle[]> {
  return db.select().from(schema.r360Cycles).orderBy(desc(schema.r360Cycles.createdAt), desc(schema.r360Cycles.id));
}

export async function getCycle(id: number): Promise<R360Cycle | null> {
  const [c] = await db.select().from(schema.r360Cycles).where(eq(schema.r360Cycles.id, id)).limit(1);
  return c ?? null;
}

export async function getOpenCycle(): Promise<R360Cycle | null> {
  const [c] = await db.select().from(schema.r360Cycles).where(eq(schema.r360Cycles.status, "open")).limit(1);
  return c ?? null;
}

export async function createCycle(input: { name: string; periodKey: string }): Promise<R360Cycle> {
  const [c] = await db.insert(schema.r360Cycles).values(input).returning();
  return c;
}

/**
 * 期を開く：今の在籍メンバーの上長・三人組の印を r360_cycle_people に写し、割り当て（self と peer）を作る。draft のときだけ。
 * 回答中の期が他にあれば拒否（DB の部分一意索引でも止まる）。開いた後の組織変更はこの期に影響しない。
 */
export async function openCycle(id: number): Promise<{ people: number; assignments: number }> {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(schema.r360Cycles).where(eq(schema.r360Cycles.id, id)).for("update").limit(1);
    if (!c) throw new R360Error("期が見つかりません");
    if (c.status !== "draft") throw new R360Error("下書きの期だけを開けます");
    const [other] = await tx.select({ id: schema.r360Cycles.id }).from(schema.r360Cycles).where(eq(schema.r360Cycles.status, "open")).limit(1);
    if (other) throw new R360Error("回答中の期がほかにあります。先に締めてください");
    const people = await tx
      .select({ id: schema.members.id, leadMemberId: schema.members.leadMemberId, inTrio: schema.members.inTrio })
      .from(schema.members)
      .where(isNull(schema.members.archivedAt))
      .orderBy(asc(schema.members.id));
    const plan = planAssignments(people);
    if (people.length > 0) {
      await tx
        .insert(schema.r360CyclePeople)
        .values(people.map((m) => ({ cycleId: id, memberId: m.id, leadMemberId: m.leadMemberId, inTrio: m.inTrio })));
    }
    if (plan.length > 0) {
      await tx.insert(schema.r360Assignments).values(plan.map((p) => ({ cycleId: id, raterId: p.raterId, rateeId: p.rateeId, kind: p.kind })));
    }
    await tx.update(schema.r360Cycles).set({ status: "open", openedAt: new Date() }).where(eq(schema.r360Cycles.id, id));
    return { people: people.length, assignments: plan.length };
  });
}

/**
 * 期を締める（open のときだけ）。writeMetric のときは同じトランザクションで、提出済みの他者評価が 1 件以上ある人の
 * 他者評価の平均（小数 1 桁）を talent_metric_values の review_360（期間 = 期の period_key）に書く。
 * 指標 review_360 が無い・アーカイブ済みなら締めない（指標は自動で作らない）。
 * writeMetric = false（R360_AUDIENCE=admin の運用テスト中）は書かない：review_360 は本人・上長ラインにも見えるため、
 * 管理者だけに出している間の結果をそこから漏らさない。全員に出した後で「再計算して反映」を押す。
 */
export async function closeCycle(id: number, actorId: number, opts: { writeMetric: boolean }): Promise<{ written: number | null }> {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(schema.r360Cycles).where(eq(schema.r360Cycles.id, id)).for("update").limit(1);
    if (!c) throw new R360Error("期が見つかりません");
    if (c.status !== "open") throw new R360Error("回答中の期だけを締められます");
    const metricId = opts.writeMetric ? await reviewMetricId(tx) : null;
    await tx.update(schema.r360Cycles).set({ status: "closed", closedAt: new Date() }).where(eq(schema.r360Cycles.id, id));
    return { written: metricId === null ? null : await writeReviewMetric(tx, c, metricId, actorId) };
  });
}

/** 締めた期の review_360 を計算し直して書く（「再計算して反映」）。何度押しても同じ期間の値を上書きするだけ。 */
export async function recalcCycle(id: number, actorId: number): Promise<{ written: number }> {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(schema.r360Cycles).where(eq(schema.r360Cycles.id, id)).for("update").limit(1);
    if (!c) throw new R360Error("期が見つかりません");
    if (c.status !== "closed") throw new R360Error("締めた期だけを反映できます");
    const metricId = await reviewMetricId(tx);
    return { written: await writeReviewMetric(tx, c, metricId, actorId) };
  });
}

async function reviewMetricId(tx: Tx): Promise<number> {
  const [m] = await tx
    .select({ id: schema.talentMetrics.id, archivedAt: schema.talentMetrics.archivedAt })
    .from(schema.talentMetrics)
    .where(eq(schema.talentMetrics.key, REVIEW_METRIC_KEY))
    .limit(1);
  if (!m) throw new R360Error(`タレント指標「${REVIEW_METRIC_KEY}」（360評価）がありません。管理 → タレントで指標を確かめてから締めてください（自動では作りません）`);
  if (m.archivedAt) throw new R360Error(`タレント指標「${REVIEW_METRIC_KEY}」（360評価）がアーカイブされています。管理 → タレントで戻してから締めてください`);
  return m.id;
}

async function writeReviewMetric(tx: Tx, cycle: R360Cycle, metricId: number, actorId: number): Promise<number> {
  const ratees = await tx
    .selectDistinct({ rateeId: schema.r360Assignments.rateeId })
    .from(schema.r360Assignments)
    .where(
      and(
        eq(schema.r360Assignments.cycleId, cycle.id),
        eq(schema.r360Assignments.kind, "peer"),
        isNotNull(schema.r360Assignments.submittedAt),
      ),
    )
    .orderBy(asc(schema.r360Assignments.rateeId));
  let written = 0;
  for (const { rateeId } of ratees) {
    const { summary } = await loadResults(cycle.id, rateeId, null, tx);
    if (summary.peerAverage === null || summary.peerCount === 0) continue;
    const value = String(round1(summary.peerAverage));
    const note = `360度評価 ${cycle.name}：他者 ${summary.peerCount} 人の平均`;
    await tx
      .insert(schema.talentMetricValues)
      .values({ memberId: rateeId, metricId, periodKey: cycle.periodKey, value, note, enteredBy: actorId })
      .onConflictDoUpdate({
        target: [schema.talentMetricValues.memberId, schema.talentMetricValues.metricId, schema.talentMetricValues.periodKey],
        set: { value, note, enteredBy: actorId, updatedAt: new Date() },
      });
    written++;
  }
  return written;
}

// ─── 割り当て ────────────────────────────────────────────────────────

export type AssignmentRow = {
  id: number;
  cycleId: number;
  cycleName: string;
  cycleStatus: R360CycleStatus;
  raterId: number;
  rateeId: number;
  rateeName: string;
  kind: R360AssignmentKind;
  submittedAt: Date | null;
  answered: number;
};

const answeredCount = sql<number>`(select count(*)::int from ${schema.r360Answers} where ${schema.r360Answers.assignmentId} = ${schema.r360Assignments.id})`;

function assignmentSelect() {
  return db
    .select({
      id: schema.r360Assignments.id,
      cycleId: schema.r360Assignments.cycleId,
      cycleName: schema.r360Cycles.name,
      cycleStatus: schema.r360Cycles.status,
      raterId: schema.r360Assignments.raterId,
      rateeId: schema.r360Assignments.rateeId,
      rateeName: schema.members.name,
      kind: schema.r360Assignments.kind,
      submittedAt: schema.r360Assignments.submittedAt,
      answered: answeredCount,
    })
    .from(schema.r360Assignments)
    .innerJoin(schema.r360Cycles, eq(schema.r360Cycles.id, schema.r360Assignments.cycleId))
    .innerJoin(schema.members, eq(schema.members.id, schema.r360Assignments.rateeId));
}

/** 自分が評価する割り当て（自己評価 → 相手の名前順）。 */
export async function myAssignments(cycleId: number, raterId: number): Promise<AssignmentRow[]> {
  const rows = await assignmentSelect().where(and(eq(schema.r360Assignments.cycleId, cycleId), eq(schema.r360Assignments.raterId, raterId)));
  return rows.sort((a, b) => (a.kind === b.kind ? a.rateeName.localeCompare(b.rateeName, "ja") || a.rateeId - b.rateeId : a.kind === "self" ? -1 : 1));
}

export async function getAssignment(id: number): Promise<AssignmentRow | null> {
  const [row] = await assignmentSelect().where(eq(schema.r360Assignments.id, id)).limit(1);
  return row ?? null;
}

export async function assignmentAnswers(id: number): Promise<{ questionNo: number; value: number }[]> {
  return db
    .select({ questionNo: schema.r360Answers.questionNo, value: schema.r360Answers.value })
    .from(schema.r360Answers)
    .where(eq(schema.r360Answers.assignmentId, id))
    .orderBy(asc(schema.r360Answers.questionNo));
}

export async function assignmentComments(id: number): Promise<{ free1: string; free2: string }> {
  const [c] = await db
    .select({ free1: schema.r360Comments.free1, free2: schema.r360Comments.free2 })
    .from(schema.r360Comments)
    .where(eq(schema.r360Comments.assignmentId, id))
    .limit(1);
  return c ?? { free1: "", free2: "" };
}

/**
 * 書いてよい割り当て（評価者が本人・未提出・期が回答中）の条件。
 * 割り当ての行を FOR UPDATE、期の行を FOR SHARE で押さえる：提出（割り当ての行を更新）・締め（期の行を FOR UPDATE）と
 * 同時に来ても、相手の確定を待ってから最新の行で条件を見直すので、提出後・締め後には書けない（READ COMMITTED の再評価）。
 */
const writable = (id: number, raterId: number) => sql`exists (
  select 1 from ${schema.r360Assignments} a join ${schema.r360Cycles} c on c.id = a.cycle_id
  where a.id = ${id} and a.rater_id = ${raterId} and a.submitted_at is null and c.status = 'open'
  for update of a for share of c
)`;

/** 1 問の回答を保存（押すたびに保存）。書けなければ false。 */
export async function saveAnswer(id: number, raterId: number, questionNo: number, value: 0 | 1): Promise<boolean> {
  const res = await db.execute(sql`
    insert into ${schema.r360Answers} (assignment_id, question_no, value)
    select ${id}, ${questionNo}, ${value} where ${writable(id, raterId)}
    on conflict (assignment_id, question_no) do update set value = excluded.value, updated_at = now()
  `);
  return (res.rowCount ?? 0) > 0;
}

export async function saveComments(id: number, raterId: number, free1: string, free2: string): Promise<boolean> {
  const res = await db.execute(sql`
    insert into ${schema.r360Comments} (assignment_id, free1, free2)
    select ${id}, ${free1}, ${free2} where ${writable(id, raterId)}
    on conflict (assignment_id) do update set free1 = excluded.free1, free2 = excluded.free2, updated_at = now()
  `);
  return (res.rowCount ?? 0) > 0;
}

/** 提出（111 問すべて答えたときだけ）。提出できなければ理由を返す。 */
export async function submitAssignment(id: number, raterId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const rows = await db
    .update(schema.r360Assignments)
    .set({ submittedAt: new Date() })
    .where(
      and(
        eq(schema.r360Assignments.id, id),
        sql`${writable(id, raterId)}`,
        sql`(select count(*) from ${schema.r360Answers} where ${schema.r360Answers.assignmentId} = ${id}) = ${QUESTION_COUNT}`,
      ),
    )
    .returning({ id: schema.r360Assignments.id });
  if (rows.length > 0) return { ok: true };
  const a = await getAssignment(id);
  if (!a || a.raterId !== raterId) return { ok: false, error: "この割り当ては開けません" };
  if (a.submittedAt) return { ok: false, error: "提出済みです" };
  if (a.cycleStatus !== "open") return { ok: false, error: "この期は締め切られています" };
  return { ok: false, error: `未回答があります（${a.answered} / ${QUESTION_COUNT}）` };
}

// ─── 結果 ───────────────────────────────────────────────────────────

/**
 * 結果を見ている人。seesOpenCycle = 回答中の期の途中経過を見てよいか（期を運用する管理者だけ）。
 * それ以外の人には回答中の期の他者評価を出さない：提出のたびに数字が変わるのを見比べると、直前に出した人の答えが分かるため。
 */
export type R360Viewer = { id: number; seesOpenCycle: boolean };

export type R360Results = {
  summary: ResultSummary;
  /** 回答中の期のため他者評価（平均・内訳・自由記述）を伏せているか。伏せているとき summary の他者分は空。 */
  peerWithheld: boolean;
  selfSubmitted: boolean;
  /** 他者の割り当ての数（提出済み・未提出を含む）。 */
  peerAssigned: number;
  /** 自由記述。書いた人は出さない（他者の分は文の順に並べ替える）。 */
  selfComments: { free1: string; free2: string } | null;
  peerComments: { free1: string[]; free2: string[] };
};

/**
 * ある人の結果（その期）。集計に使うのは提出済みの割り当てだけ。呼ぶ前に canViewR360 を確かめる。
 * viewer = null は人に見せない計算（review_360 への反映）だけで使う。人に見せるときは必ず viewer を渡す
 * （回答中の期の他者評価を伏せる・見ている人自身の回答を引いて内訳を伏せるかを決める）。
 */
export async function loadResults(cycleId: number, rateeId: number, viewer: R360Viewer | null, q: Q = db): Promise<R360Results> {
  const [cycle] = await q.select({ status: schema.r360Cycles.status }).from(schema.r360Cycles).where(eq(schema.r360Cycles.id, cycleId)).limit(1);
  if (!cycle) throw new R360Error("期が見つかりません");
  const peerWithheld = viewer !== null && cycle.status !== "closed" && !viewer.seesOpenCycle;
  const list = await q
    .select({
      id: schema.r360Assignments.id,
      kind: schema.r360Assignments.kind,
      raterId: schema.r360Assignments.raterId,
      submittedAt: schema.r360Assignments.submittedAt,
    })
    .from(schema.r360Assignments)
    .where(and(eq(schema.r360Assignments.cycleId, cycleId), eq(schema.r360Assignments.rateeId, rateeId)));
  const submitted = list.filter((a) => a.submittedAt !== null && !(peerWithheld && a.kind === "peer"));
  const ids = submitted.map((a) => a.id);
  const answerRows = ids.length
    ? await q
        .select({ assignmentId: schema.r360Answers.assignmentId, questionNo: schema.r360Answers.questionNo, value: schema.r360Answers.value })
        .from(schema.r360Answers)
        .where(inArray(schema.r360Answers.assignmentId, ids))
    : [];
  const commentRows = ids.length ? await q.select().from(schema.r360Comments).where(inArray(schema.r360Comments.assignmentId, ids)) : [];
  const byAssignment = new Map<number, { questionNo: number; value: number }[]>();
  for (const r of answerRows) {
    const arr = byAssignment.get(r.assignmentId) ?? [];
    arr.push(r);
    byAssignment.set(r.assignmentId, arr);
  }
  const selfA = submitted.find((a) => a.kind === "self") ?? null;
  const peerA = submitted.filter((a) => a.kind === "peer");
  const summary = summarize({
    self: selfA ? toSheet(byAssignment.get(selfA.id) ?? []) : null,
    peers: peerA.map((a) => toSheet(byAssignment.get(a.id) ?? [])),
    knownPeers: viewer ? peerA.filter((a) => a.raterId === viewer.id).length : 0,
  });
  const commentOf = new Map(commentRows.map((c) => [c.assignmentId, c]));
  // 内訳を伏せるとき（誰か分からない他者が 2 人未満）は他者の自由記述も出さない：文面から書いた人が分かるため
  const peerIds = new Set(summary.peerDetailHidden ? [] : peerA.map((a) => a.id));
  const peerComments = commentRows.filter((c) => peerIds.has(c.assignmentId));
  const nonEmptySorted = (xs: string[]) => xs.map((s) => s.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b, "ja"));
  const selfC = selfA ? commentOf.get(selfA.id) : undefined;
  return {
    summary,
    peerWithheld,
    selfSubmitted: selfA !== null,
    peerAssigned: list.filter((a) => a.kind === "peer").length,
    selfComments: selfC ? { free1: selfC.free1.trim(), free2: selfC.free2.trim() } : null,
    peerComments: {
      free1: nonEmptySorted(peerComments.map((c) => c.free1)),
      free2: nonEmptySorted(peerComments.map((c) => c.free2)),
    },
  };
}

/** その人の結果がある期（下書き以外で、その人についての提出が 1 件以上）。新しい順。 */
export async function cyclesWithResultsFor(memberId: number): Promise<R360Cycle[]> {
  return db
    .selectDistinct({
      id: schema.r360Cycles.id,
      name: schema.r360Cycles.name,
      periodKey: schema.r360Cycles.periodKey,
      status: schema.r360Cycles.status,
      openedAt: schema.r360Cycles.openedAt,
      closedAt: schema.r360Cycles.closedAt,
      createdAt: schema.r360Cycles.createdAt,
    })
    .from(schema.r360Cycles)
    .innerJoin(schema.r360Assignments, eq(schema.r360Assignments.cycleId, schema.r360Cycles.id))
    .where(
      and(
        ne(schema.r360Cycles.status, "draft"),
        eq(schema.r360Assignments.rateeId, memberId),
        isNotNull(schema.r360Assignments.submittedAt),
      ),
    )
    .orderBy(desc(schema.r360Cycles.createdAt), desc(schema.r360Cycles.id));
}

/** その期の写しにその人が入っているか（結果ページの 404 判定）。 */
export async function isCyclePerson(cycleId: number, memberId: number): Promise<boolean> {
  const [r] = await db
    .select({ id: schema.r360CyclePeople.memberId })
    .from(schema.r360CyclePeople)
    .where(and(eq(schema.r360CyclePeople.cycleId, cycleId), eq(schema.r360CyclePeople.memberId, memberId)))
    .limit(1);
  return r !== undefined;
}

// ─── 管理 ───────────────────────────────────────────────────────────

export type ProgressRow = {
  memberId: number;
  name: string;
  /** その人が評価する割り当て（本人＋相手）。 */
  toRate: number;
  rated: number;
  /** その人を他者が評価する割り当て。 */
  peerAssigned: number;
  peerSubmitted: number;
  selfSubmitted: boolean;
};

/** 人ごとの進み具合（割り当てのある人だけ。並びはメンバーの並び順）。 */
export async function cycleProgress(cycleId: number): Promise<ProgressRow[]> {
  const people = await db
    .select({ id: schema.members.id, name: schema.members.name })
    .from(schema.r360CyclePeople)
    .innerJoin(schema.members, eq(schema.members.id, schema.r360CyclePeople.memberId))
    .where(eq(schema.r360CyclePeople.cycleId, cycleId))
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
  const rows = await db
    .select({
      raterId: schema.r360Assignments.raterId,
      rateeId: schema.r360Assignments.rateeId,
      kind: schema.r360Assignments.kind,
      submittedAt: schema.r360Assignments.submittedAt,
    })
    .from(schema.r360Assignments)
    .where(eq(schema.r360Assignments.cycleId, cycleId));
  return people
    .map((p) => {
      const mine = rows.filter((r) => r.raterId === p.id);
      const aboutMe = rows.filter((r) => r.rateeId === p.id && r.kind === "peer");
      return {
        memberId: p.id,
        name: p.name,
        toRate: mine.length,
        rated: mine.filter((r) => r.submittedAt !== null).length,
        peerAssigned: aboutMe.length,
        peerSubmitted: aboutMe.filter((r) => r.submittedAt !== null).length,
        selfSubmitted: mine.some((r) => r.kind === "self" && r.submittedAt !== null),
      };
    })
    .filter((r) => r.toRate > 0 || r.peerAssigned > 0);
}

/** 人のページの「360評価」：結果がある一番新しい期とその結果。無ければ null。呼ぶ前に canViewR360 を確かめる。 */
export async function latestResultFor(memberId: number, viewer: R360Viewer): Promise<{ cycle: R360Cycle; results: R360Results } | null> {
  const [cycle] = await cyclesWithResultsFor(memberId);
  if (!cycle) return null;
  return { cycle, results: await loadResults(cycle.id, memberId, viewer) };
}
