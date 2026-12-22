/**
 * 入退社（/onoff）の入口。ページは requireOnoffPage、Server Action は onoffAction（管理者だけのものは onoffAdminAction）、API は requireOnoffApi。
 * どれも onoff.use（管理者として見ている管理者と「労務・総務」の印のあるメンバー。オーナーは除く）を通さないと 403。
 */
import "server-only";
import { revalidatePath } from "next/cache";
import { assertCan, type Actor } from "@/lib/authz";
import { requireActor, requireActorPage } from "@/lib/session";
import * as v from "@/lib/validate";
import { CsvFormatError } from "@/lib/onoff/types";
import { memberPersonViolationMessage } from "@/lib/onoff/person-owner";

export type ActionResult = { ok: true; message: string } | { ok: false; error: string } | null;

export async function requireOnoffPage(): Promise<Actor> {
  const actor = await requireActorPage();
  assertCan(actor, "onoff.use", null);
  return actor;
}

export async function requireOnoffAdminPage(): Promise<Actor> {
  const actor = await requireActorPage();
  assertCan(actor, "onoff.admin", null);
  return actor;
}

/** Server Action・API の入口（未ログイン 401、権限なし 403）。 */
export async function requireOnoff(): Promise<Actor> {
  const actor = await requireActor();
  assertCan(actor, "onoff.use", null);
  return actor;
}

/** 検証エラー・一意制約違反などを利用者向けの文言に。それ以外は投げ直す（握りつぶさない）。 */
export function toActionError(err: unknown): ActionResult {
  if (err instanceof v.ValidationError || err instanceof CsvFormatError) return { ok: false, error: err.message };
  const code = (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code;
  if (code === "23505") return { ok: false, error: "同じ名前のものがすでにあります" };
  if (code === "23503") return { ok: false, error: "参照先が見つかりません" };
  const pairError = memberPersonViolationMessage(err);
  if (pairError) return { ok: false, error: pairError };
  if (code === "23514") return { ok: false, error: "値の範囲が正しくありません" };
  throw err;
}

/** 入退社の画面を作り直す（一覧・社員・サービスの各ページ）。 */
export function revalidateOnoff() {
  revalidatePath("/onoff", "layout");
}

/** requireOnoff → fn（検証・保存）→ 画面の作り直し。fn の返す文言を ok で返す。 */
export async function onoffAction(fn: (actor: Actor) => Promise<string>): Promise<ActionResult> {
  const actor = await requireOnoff();
  try {
    const message = await fn(actor);
    revalidateOnoff();
    return { ok: true, message };
  } catch (err) {
    return toActionError(err);
  }
}

/** onoffAction の管理者版（onoff.admin。手順ひな形・担当者・現場フォームのリンク）。 */
export async function onoffAdminAction(fn: (actor: Actor) => Promise<string>): Promise<ActionResult> {
  const actor = await requireActor();
  assertCan(actor, "onoff.admin", null);
  try {
    const message = await fn(actor);
    revalidateOnoff();
    return { ok: true, message };
  } catch (err) {
    return toActionError(err);
  }
}
