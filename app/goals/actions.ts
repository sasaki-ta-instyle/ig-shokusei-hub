"use server";
/**
 * 目標シートの保存。クライアントは今の入力をまるごと JSON（hidden の data）で送り、
 * サーバは書ける組（本人の項目 / 上長の項目 / 経営評価）だけを今の値に重ねて保存する（lib/goals/data.ts の saveGoalSheetFor）。
 * 書けない項目を送っても値は変わらない。オーナーはどの項目も書かない（403）。締めた期・始まっていない期は誰も書けない。
 * 期を締める・締めを外すのは管理者として見ている管理者だけ（goal.closePeriod。setGoalPeriodClosed が確かめ直す）。
 */
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { saveGoalSheetFor, setGoalPeriodClosed } from "@/lib/goals/data";

export type GoalActionResult = { ok: true; message: string } | { ok: false; error: string } | null;

export async function saveGoalSheet(_prev: GoalActionResult, fd: FormData): Promise<GoalActionResult> {
  try {
    const actor = await requireActor();
    const memberId = v.id(fd, "memberId", "メンバー");
    const periodCode = v.text(fd, "periodCode", "期", { max: 20 });
    const raw = fd.get("data");
    if (typeof raw !== "string") throw new v.ValidationError("入力の形が正しくありません");
    await saveGoalSheetFor(actor, memberId, periodCode, raw);
    revalidatePath("/", "layout");
    return { ok: true, message: "保存しました" };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
}

async function setClosed(fd: FormData, closed: boolean): Promise<GoalActionResult> {
  try {
    const actor = await requireActor();
    const periodCode = v.text(fd, "periodCode", "期", { max: 20 });
    await setGoalPeriodClosed(actor, periodCode, closed);
    revalidatePath("/", "layout");
    return { ok: true, message: closed ? "この期を締めました" : "締めを外しました" };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
}

export async function closeGoalPeriod(_prev: GoalActionResult, fd: FormData): Promise<GoalActionResult> {
  return setClosed(fd, true);
}

export async function reopenGoalPeriod(_prev: GoalActionResult, fd: FormData): Promise<GoalActionResult> {
  return setClosed(fd, false);
}
