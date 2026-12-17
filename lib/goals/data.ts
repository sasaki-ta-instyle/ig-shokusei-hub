/**
 * 目標シートの読み書き（サーバ専用）。権限は呼ぶ側が lib/goals/access で確かめ、保存（saveGoalSheetFor）はここでも確かめ直す。
 * 保存は「今の値に、書ける組（self / lead / mgmt）の項目だけを重ねる」。同じシートを本人と上長が同時に保存しても、
 * 行を押さえてから重ねるので、お互いの項目を消さない。
 */
import "server-only";
import { forbidden } from "next/navigation";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { Actor } from "@/lib/authz";
import { ValidationError } from "@/lib/validate";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { goalAccess } from "./access";
import { editableGroups } from "./access-rules";
import { loadGoalLinkChoices } from "./link-data";
import { rejectedLinkRows } from "./links";
import { createDefaultGoalSheet, mergeGoalSheet, normalizeGoalSheet, type GoalSheetData } from "./sheet";

/** startDate / endDate = 期の始まり・終わりの日（'YYYY-MM-DD'。② 在籍期間は終わりの日で数え、つなぐ先のプロジェクトは始まりの日より後に終わるものだけ）。 */
export type GoalPeriod = { id: number; code: string; label: string; startDate: string; endDate: string };

/** 今の期（periods.is_current）。無ければ null。 */
export async function getCurrentGoalPeriod(): Promise<GoalPeriod | null> {
  const [p] = await db
    .select({ id: schema.periods.id, code: schema.periods.code, label: schema.periods.label, startDate: schema.periods.startDate, endDate: schema.periods.endDate })
    .from(schema.periods)
    .where(eq(schema.periods.isCurrent, true))
    .limit(1);
  return p ?? null;
}

export type StoredGoalSheet = { data: GoalSheetData; updatedAt: Date; updatedByName: string | null };

/** その人のその期のシート。無ければ null（未記入）。data は正規化して返す。 */
export async function loadGoalSheet(memberId: number, periodCode: string): Promise<StoredGoalSheet | null> {
  const [row] = await db
    .select({ data: schema.goalSheets.data, updatedAt: schema.goalSheets.updatedAt, updatedByName: schema.members.name })
    .from(schema.goalSheets)
    .leftJoin(schema.members, eq(schema.members.id, schema.goalSheets.updatedBy))
    .where(and(eq(schema.goalSheets.memberId, memberId), eq(schema.goalSheets.periodCode, periodCode)))
    .limit(1);
  if (!row) return null;
  return { data: normalizeGoalSheet(row.data).data, updatedAt: row.updatedAt, updatedByName: row.updatedByName };
}

/** 一覧用：その期にシートがある人と最終更新。 */
export async function loadGoalSheetStatuses(memberIds: readonly number[], periodCode: string): Promise<Map<number, Date>> {
  if (memberIds.length === 0) return new Map();
  const rows = await db
    .select({ memberId: schema.goalSheets.memberId, updatedAt: schema.goalSheets.updatedAt })
    .from(schema.goalSheets)
    .where(and(eq(schema.goalSheets.periodCode, periodCode), inArray(schema.goalSheets.memberId, [...memberIds])));
  return new Map(rows.map((r) => [r.memberId, r.updatedAt]));
}

/** 入力 JSON の上限（文字数）。全項目を上限まで書いても収まる大きさ。 */
const RAW_MAX = 200_000;

/**
 * 保存の中身（Server Action からも、確認用のスクリプトからも呼ぶ）。
 * 1. 対象が在籍中か・期が今の期か  2. 書ける組を lib/goals/access で決め（無ければ 403）
 * 3. 入力を正規化（知らないキー・型違い・長すぎる文字があれば保存しない）
 * 4. 行を押さえ、今の値に書ける組の項目だけを重ねて、もう一度正規化して保存
 * 5. 本人の欄を書くとき：SMART 目標のつなぐ先が本人の選べるもの（lib/goals/links.ts）か確かめる。
 *    選べないものを新しく付けていれば保存しない。今の値と同じもの（あとで選べなくなったもの）はそのまま残す
 */
export async function saveGoalSheetFor(actor: Actor, memberId: number, periodCode: string, raw: string): Promise<void> {
  const [subject] = await loadMemberRefs([memberId]);
  if (!subject || subject.archived) throw new ValidationError("メンバーが見つかりません");
  const access = goalAccess(actor, subject.ref);
  if (!access.view) forbidden();
  const allowed = editableGroups(access);
  if (allowed.size === 0) forbidden();

  const period = await getCurrentGoalPeriod();
  if (!period) throw new ValidationError("今の期が決まっていません");
  if (period.code !== periodCode) throw new ValidationError("期が切り替わりました。ページを開き直してください");

  if (raw.length > RAW_MAX) throw new ValidationError("入力が大きすぎます");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError("入力の形が正しくありません");
  }
  const incoming = normalizeGoalSheet(parsed);
  if (incoming.issues.length > 0) throw new ValidationError("入力の形が正しくありません（長すぎる項目や選べない値があります）");
  // つなぐ先を書くのは本人の欄だけ（editSelf = 本人）。選べるものは本人の役割・職制・プロジェクトで決まる
  const linkChoices = allowed.has("self") ? await loadGoalLinkChoices(memberId, period.startDate) : null;

  await db.transaction(async (tx) => {
    // 行が無ければ初期値で作ってから押さえる（同時に保存しても片方の項目を消さない）
    await tx
      .insert(schema.goalSheets)
      .values({ memberId, periodCode, data: createDefaultGoalSheet(), updatedBy: actor.id })
      .onConflictDoNothing({ target: [schema.goalSheets.memberId, schema.goalSheets.periodCode] });
    const [row] = await tx
      .select({ id: schema.goalSheets.id, data: schema.goalSheets.data })
      .from(schema.goalSheets)
      .where(and(eq(schema.goalSheets.memberId, memberId), eq(schema.goalSheets.periodCode, periodCode)))
      .for("update");
    const stored = normalizeGoalSheet(row.data).data;
    if (linkChoices) {
      const rejected = rejectedLinkRows(
        incoming.data.personal.smartGoals.map((g) => g.link),
        stored.personal.smartGoals.map((g) => g.link),
        linkChoices,
      );
      if (rejected.length > 0) throw new ValidationError(`目標 ${rejected.map((i) => i + 1).join("・")} のつなぐ先は選べません。選び直してください`);
    }
    const merged = normalizeGoalSheet(mergeGoalSheet(stored, incoming.data, allowed)).data;
    await tx
      .update(schema.goalSheets)
      .set({ data: merged, updatedBy: actor.id, updatedAt: sql`now()` })
      .where(eq(schema.goalSheets.id, row.id));
  });
}
