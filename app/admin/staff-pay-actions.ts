"use server";
/**
 * 社員以外（アルバイト・派遣・業務委託）の人の時給・月額（staff_pays）の記録と取り消し。入退社の社員ページから使う。
 * 入口で requireActor → canSetEmployment（管理者と、入退社で登録する人。拒否は 403）→ 入力検証の順に通す（雇用区分と同じ人）。
 * 主な職制の PL の社員以外の人件費に自動で入る（lib/pl/staff-pay.ts）。
 */
import { revalidatePath } from "next/cache";
import { forbidden } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { canSetEmployment } from "@/lib/authz";
import { STAFF_PAY_BASIS_LABEL } from "@/lib/master-labels";
import { readStaffPay } from "@/lib/members/staff-pay";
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
    // PL の数字が変わるので全体を作り直す
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    const code = (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, error: "同じ適用日の行がすでにあります（その行を消してから入れ直してください）" };
    throw err;
  }
}

/** 適用日ごとに 1 行足す。0 円はそこでやめる。 */
export async function addStaffPay(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(fd, async (actorId, memberId) => {
    const { basis, amount } = readStaffPay(fd);
    const effectiveOn = v.isoDate(fd, "effectiveOn", "適用日");
    const note = v.optionalText(fd, "note", "メモ", { max: NOTE_MAX });
    await db.insert(schema.staffPays).values({ memberId, effectiveOn, basis, amount, note, createdBy: actorId });
    return `${STAFF_PAY_BASIS_LABEL[basis]} ${amount.toLocaleString("ja-JP")} 円を記録しました`;
  });
}

/** 間違えた行を消す。 */
export async function deleteStaffPay(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return run(fd, async (_actorId, memberId) => {
    const rowId = v.id(fd, "id", "id");
    const S = schema.staffPays;
    const r = await db
      .delete(S)
      .where(and(eq(S.id, rowId), eq(S.memberId, memberId)))
      .returning({ id: S.id });
    if (r.length === 0) throw new v.ValidationError("時給・月額の行が見つかりません");
    return "時給・月額の行を消しました";
  });
}
