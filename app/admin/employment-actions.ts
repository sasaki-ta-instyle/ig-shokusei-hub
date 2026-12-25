"use server";
/**
 * メンバーの雇用区分（社員・アルバイト・派遣・業務委託）の記録と取り消し。入退社の社員ページから使う（管理 → メンバー は見るだけ）。
 * 入口で requireActor → canSetEmployment（管理者と、入退社で登録する人。拒否は 403）→ 入力検証の順に通す。
 * 社員以外の週は職制 PL で人件費に入れず、社員以外の人件費で持つ（lib/pl/wage.ts の isExpensedOn）。
 */
import { revalidatePath } from "next/cache";
import { forbidden } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { canSetEmployment } from "@/lib/authz";
import { EMPLOYMENT_CATEGORIES, EMPLOYMENT_CATEGORY_LABEL } from "@/lib/master-labels";
import { insertEmploymentChange } from "@/lib/members/employment";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import type { ActionResult } from "./actions";

const NOTE_MAX = 200;

async function run(fd: FormData, fn: (actorId: number, memberId: number) => Promise<string>): Promise<ActionResult> {
  const actor = await requireActor();
  if (!canSetEmployment(actor)) forbidden();
  try {
    const memberId = v.id(fd, "memberId", "メンバー");
    const [m] = await db.select({ id: schema.members.id }).from(schema.members).where(eq(schema.members.id, memberId));
    if (!m) throw new v.ValidationError("メンバーが見つかりません");
    const message = await fn(actor.id, memberId);
    // PL・台帳・メンバー一覧・入退社の画面の数字が変わるので全体を作り直す
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    const code = (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, error: "同じ適用日の行がすでにあります（その行を消してから入れ直してください）" };
    throw err;
  }
}

/** 適用日ごとに 1 行足す。 */
export async function addEmploymentChange(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(fd, async (actorId, memberId) => {
    const category = v.oneOf(fd, "category", "雇用区分", EMPLOYMENT_CATEGORIES);
    const effectiveOn = v.isoDate(fd, "effectiveOn", "適用日");
    const note = v.optionalText(fd, "note", "メモ", { max: NOTE_MAX });
    await insertEmploymentChange(db, { memberId, effectiveOn, category, note, createdBy: actorId });
    return `雇用区分を「${EMPLOYMENT_CATEGORY_LABEL[category]}」で記録しました`;
  });
}

/** 間違えた行を消す。 */
export async function deleteEmploymentChange(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(fd, async (_actorId, memberId) => {
    const rowId = v.id(fd, "id", "id");
    const E = schema.employmentChanges;
    const r = await db
      .delete(E)
      .where(and(eq(E.id, rowId), eq(E.memberId, memberId)))
      .returning({ id: E.id });
    if (r.length === 0) throw new v.ValidationError("雇用区分の行が見つかりません");
    return "雇用区分の行を消しました";
  });
}
