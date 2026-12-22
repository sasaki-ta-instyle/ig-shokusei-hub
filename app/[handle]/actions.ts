"use server";
/**
 * 人のページ（/<handle>）の保存。入口で requireActor → lib/talent/access の判定（拒否は 403）→ 入力検証（lib/validate）の順に通す。
 * - 入社日・生年月日・MBTI・グレード・報酬・指標の値：管理者として見ているときだけ（AUTH_MODE=open では誰もできない）
 * - 個人インフラ（手当・人ごとのツール）：本人と管理者（talent.editInfra。AUTH_MODE=open では誰もできない）
 * - 上長メモ：その人の上長ラインと管理者。本人は書けない・見られない。直す・消すのは書いた人か管理者
 */
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { assertTalent, canEditInfra, canEditLeadNote, canEditTalent, talentAccess } from "@/lib/talent/access";
import { isGrade } from "@/lib/talent/grades";
import { isPeriodKey, parseMetricValue, periodFormatError } from "@/lib/talent/metrics";
import { parseMbti } from "@/lib/talent/mbti";
import { todayIso } from "@/lib/dates";

export type ActionResult = { ok: true; message: string } | { ok: false; error: string } | null;

const SCENE_MAX = 40;
const FACT_MAX = 2000;
const NOTE_MAX = 200;
const SALARY_MAX = 2_000_000_000;
const BIRTH_MIN = "1900-01-01";

async function run(fn: () => Promise<string>): Promise<ActionResult> {
  try {
    const message = await fn();
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, error: "同じ日付の行がすでにあります（その行を直すか消してください）" };
    if (code === "23503") return { ok: false, error: "参照先が見つかりません" };
    if (code === "23514") return { ok: false, error: "値の範囲が正しくありません" };
    throw err;
  }
}

/** 在籍中のメンバー（対象）の MemberRef。 */
async function subjectRef(memberId: number) {
  const [m] = await loadMemberRefs([memberId]);
  if (!m || m.archived) throw new v.ValidationError("メンバーが見つかりません");
  return m.ref;
}

/** 管理者の入力：権限を先に確かめ、対象メンバーを返す。 */
async function editTarget(fd: FormData) {
  const actor = await requireActor();
  assertTalent(canEditTalent(actor));
  const memberId = v.id(fd, "memberId", "メンバー");
  await subjectRef(memberId);
  return { actor, memberId };
}

// ─── 入社日・生年月日・MBTI・グレード・報酬・指標（管理者） ─────────────────────────────

function optionalDate(fd: FormData, name: string, label: string): string | null {
  const raw = v.optionalText(fd, name, label, { max: 10 });
  return raw === null ? null : v.isoDate(fd, name, label);
}

/**
 * 生年月日・MBTI（空にした項目は消す）。入社日は入退社の社員が持ち主なのでここでは変えない
 * （送られてきて今の値と違えば止める。lib/onoff/person-owner.ts）。
 */
export async function saveProfile(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { memberId } = await editTarget(fd);
    if (fd.has("hireDate")) {
      const [cur] = await db.select({ hireDate: schema.members.hireDate }).from(schema.members).where(eq(schema.members.id, memberId));
      if ((cur?.hireDate ?? null) !== optionalDate(fd, "hireDate", "入社日")) throw new v.ValidationError("入社日は入退社の社員のページで直します");
    }
    const birthDate = optionalDate(fd, "birthDate", "生年月日");
    if (birthDate !== null && (birthDate > todayIso() || birthDate < BIRTH_MIN)) {
      throw new v.ValidationError("生年月日が正しくありません");
    }
    const mbti = parseMbti(v.optionalText(fd, "mbti", "MBTI", { max: 10 }) ?? "");
    if (!mbti.ok) throw new v.ValidationError(mbti.error);
    await db.update(schema.members).set({ birthDate, mbti: mbti.value }).where(eq(schema.members.id, memberId));
    return "プロフィールを保存しました";
  });
}

export async function addGradeChange(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { actor, memberId } = await editTarget(fd);
    const grade = v.text(fd, "grade", "グレード", { max: 4 });
    if (!isGrade(grade)) throw new v.ValidationError("グレードの値が正しくありません");
    const effectiveOn = v.isoDate(fd, "effectiveOn", "適用日");
    const note = v.optionalText(fd, "note", "メモ", { max: NOTE_MAX });
    await db.insert(schema.gradeChanges).values({ memberId, grade, effectiveOn, note, createdBy: actor.id });
    return "グレードを記録しました";
  });
}

export async function deleteGradeChange(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { memberId } = await editTarget(fd);
    const rowId = v.id(fd, "id", "id");
    const r = await db
      .delete(schema.gradeChanges)
      .where(and(eq(schema.gradeChanges.id, rowId), eq(schema.gradeChanges.memberId, memberId)))
      .returning({ id: schema.gradeChanges.id });
    if (r.length === 0) throw new v.ValidationError("グレードの行が見つかりません");
    return "グレードの行を消しました";
  });
}

function compensationValues(fd: FormData) {
  return {
    monthlySalary: v.int(fd, "monthlySalary", "月収", { min: 0, max: SALARY_MAX }),
    annualSalary: v.int(fd, "annualSalary", "年収", { min: 0, max: SALARY_MAX }),
    lastBonus: v.optionalInt(fd, "lastBonus", "前回ボーナス", { min: 0, max: SALARY_MAX }),
    effectiveOn: v.isoDate(fd, "effectiveOn", "適用日"),
    note: v.optionalText(fd, "note", "メモ", { max: NOTE_MAX }),
  };
}

export async function addCompensation(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { actor, memberId } = await editTarget(fd);
    await db.insert(schema.compensationRecords).values({ memberId, ...compensationValues(fd), createdBy: actor.id });
    return "報酬を記録しました";
  });
}

/** 報酬の行をその場で直す（適用日も直せる）。 */
export async function updateCompensation(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { memberId } = await editTarget(fd);
    const rowId = v.id(fd, "id", "id");
    const r = await db
      .update(schema.compensationRecords)
      .set(compensationValues(fd))
      .where(and(eq(schema.compensationRecords.id, rowId), eq(schema.compensationRecords.memberId, memberId)))
      .returning({ id: schema.compensationRecords.id });
    if (r.length === 0) throw new v.ValidationError("報酬の行が見つかりません");
    return "報酬の行を直しました";
  });
}

export async function deleteCompensation(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { memberId } = await editTarget(fd);
    const rowId = v.id(fd, "id", "id");
    const r = await db
      .delete(schema.compensationRecords)
      .where(and(eq(schema.compensationRecords.id, rowId), eq(schema.compensationRecords.memberId, memberId)))
      .returning({ id: schema.compensationRecords.id });
    if (r.length === 0) throw new v.ValidationError("報酬の行が見つかりません");
    return "報酬の行を消しました";
  });
}

// ─── 個人インフラ（手当・人ごとのツール。本人と管理者） ─────────────────────────────

/** 個人インフラの編集対象。本人と管理者だけ（talent.editInfra。AUTH_MODE=open では閉じる）。 */
async function infraTarget(fd: FormData) {
  const actor = await requireActor();
  const memberId = v.id(fd, "memberId", "メンバー");
  await subjectRef(memberId);
  assertTalent(canEditInfra(actor, memberId));
  return { actor, memberId };
}

const TOOL_NAME_MAX = 40;
const TOOL_AMOUNT_MAX = 10_000_000;

/** 手当を適用日ごとに足す（同じ適用日の行があれば止める。直すときは消して入れ直す）。グレード I の人にも入れられる（PL には入らない。経費の参考）。 */
export async function addAllowance(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { actor, memberId } = await infraTarget(fd);
    const values = {
      dcMonthly: v.int(fd, "dcMonthly", "確定拠出", { min: 0, max: SALARY_MAX }),
      housingMonthly: v.int(fd, "housingMonthly", "家賃補助", { min: 0, max: SALARY_MAX }),
      commuteMonthly: v.int(fd, "commuteMonthly", "交通費", { min: 0, max: SALARY_MAX }),
      effectiveOn: v.isoDate(fd, "effectiveOn", "適用日"),
    };
    await db.insert(schema.memberAllowances).values({ memberId, ...values, createdBy: actor.id });
    revalidatePath("/", "layout");
    return "手当を記録しました";
  });
}

export async function deleteAllowance(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { memberId } = await infraTarget(fd);
    const rowId = v.id(fd, "id", "id");
    const r = await db
      .delete(schema.memberAllowances)
      .where(and(eq(schema.memberAllowances.id, rowId), eq(schema.memberAllowances.memberId, memberId)))
      .returning({ id: schema.memberAllowances.id });
    if (r.length === 0) throw new v.ValidationError("手当の行が見つかりません");
    revalidatePath("/", "layout");
    return "手当の行を消しました";
  });
}

/** 人ごとのツールを足す（名前・月額・適用日）。同じ名前・同じ適用日の行があれば止める。 */
export async function addMemberTool(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { actor, memberId } = await infraTarget(fd);
    const values = {
      name: v.text(fd, "name", "名前", { max: TOOL_NAME_MAX }),
      monthlyAmount: v.int(fd, "monthlyAmount", "月額", { min: 0, max: TOOL_AMOUNT_MAX }),
      effectiveOn: v.isoDate(fd, "effectiveOn", "適用日"),
    };
    await db.insert(schema.memberTools).values({ memberId, ...values, createdBy: actor.id });
    revalidatePath("/", "layout");
    return values.monthlyAmount === 0 ? `${values.name} を ${values.effectiveOn} でやめました` : "ツールを記録しました";
  });
}

/** 人ごとのツールの行を消す（間違えて入れた行）。やめるときは消さずに 0 の行を足す（addMemberTool）。 */
export async function deleteMemberTool(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { memberId } = await infraTarget(fd);
    const rowId = v.id(fd, "id", "id");
    const r = await db
      .delete(schema.memberTools)
      .where(and(eq(schema.memberTools.id, rowId), eq(schema.memberTools.memberId, memberId)))
      .returning({ id: schema.memberTools.id });
    if (r.length === 0) throw new v.ValidationError("ツールの行が見つかりません");
    revalidatePath("/", "layout");
    return "ツールの行を消しました";
  });
}

/** 指標の値（同じ人・指標・期間は上書き）。 */
export async function saveMetricValue(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { actor, memberId } = await editTarget(fd);
    const metricId = v.id(fd, "metricId", "指標");
    const [metric] = await db
      .select()
      .from(schema.talentMetrics)
      .where(and(eq(schema.talentMetrics.id, metricId), isNull(schema.talentMetrics.archivedAt)))
      .limit(1);
    if (!metric) throw new v.ValidationError("指標が見つかりません");
    const periodKey = v.text(fd, "periodKey", "期間", { max: 7 });
    if (!isPeriodKey(metric.granularity, periodKey)) throw new v.ValidationError(periodFormatError(metric.granularity));
    const parsed = parseMetricValue(metric.unit, v.text(fd, "value", "値", { max: 16 }));
    if (!parsed.ok) throw new v.ValidationError(`${metric.label}は${parsed.error}`);
    const note = v.optionalText(fd, "note", "メモ", { max: NOTE_MAX });
    await db
      .insert(schema.talentMetricValues)
      .values({ memberId, metricId, periodKey, value: parsed.value, total: parsed.total, note, enteredBy: actor.id })
      .onConflictDoUpdate({
        target: [schema.talentMetricValues.memberId, schema.talentMetricValues.metricId, schema.talentMetricValues.periodKey],
        set: { value: parsed.value, total: parsed.total, note, enteredBy: actor.id, updatedAt: new Date() },
      });
    return `${metric.label}を保存しました`;
  });
}

/** 指標の値を 1 つ消す。 */
export async function deleteMetricValue(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const { memberId } = await editTarget(fd);
    const rowId = v.id(fd, "id", "id");
    const r = await db
      .delete(schema.talentMetricValues)
      .where(and(eq(schema.talentMetricValues.id, rowId), eq(schema.talentMetricValues.memberId, memberId)))
      .returning({ id: schema.talentMetricValues.id });
    if (r.length === 0) throw new v.ValidationError("指標の値が見つかりません");
    return "値を消しました";
  });
}

// ─── 上長メモ ─────────────────────────────────────────────────────────

function noteValues(fd: FormData) {
  return {
    occurredOn: v.isoDate(fd, "occurredOn", "日付"),
    scene: v.text(fd, "scene", "場面", { max: SCENE_MAX }),
    fact: v.text(fd, "fact", "事実", { max: FACT_MAX }),
  };
}

export async function addLeadNote(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const actor = await requireActor();
    const memberId = v.id(fd, "memberId", "メンバー");
    const ref = await subjectRef(memberId);
    assertTalent(talentAccess(actor, ref).writeNote);
    await db.insert(schema.leadNotes).values({ memberId, authorId: actor.id, ...noteValues(fd) });
    return "メモを残しました";
  });
}

/** メモの対象と書いた人を引き、直す・消す権限を確かめる。 */
async function editableNote(fd: FormData) {
  const actor = await requireActor();
  const noteId = v.id(fd, "id", "id");
  const [note] = await db
    .select({ memberId: schema.leadNotes.memberId, authorId: schema.leadNotes.authorId })
    .from(schema.leadNotes)
    .where(eq(schema.leadNotes.id, noteId))
    .limit(1);
  if (!note) throw new v.ValidationError("メモが見つかりません");
  const ref = await subjectRef(note.memberId);
  assertTalent(canEditLeadNote(actor, ref, note.authorId));
  return noteId;
}

export async function updateLeadNote(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const noteId = await editableNote(fd);
    await db.update(schema.leadNotes).set({ ...noteValues(fd), updatedAt: new Date() }).where(eq(schema.leadNotes.id, noteId));
    return "メモを直しました";
  });
}

export async function deleteLeadNote(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(async () => {
    const noteId = await editableNote(fd);
    await db.delete(schema.leadNotes).where(eq(schema.leadNotes.id, noteId));
    return "メモを消しました";
  });
}
