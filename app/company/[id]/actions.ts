"use server";
/**
 * 会社DB の「今すぐ読み込む」（Server Action）。毎朝 8:00 の読み込み（/api/cron/sheet-sync）と同じ処理を、その会社だけ今すぐ走らせる。
 * requireActor → assertCan(actor, "master.edit")（管理者だけ）→ 会社 ID の検証 の順に通す。
 * スプレッドシートは読むだけ（lib/sheets/google-sheets.ts は readonly のスコープと GET だけ）。失敗したら前の写しを残す（lib/sheets/sync.ts）。
 */
import { revalidatePath } from "next/cache";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";
import { createGoogleTaskSheetSource, sheetsCredentialsFromEnv } from "@/lib/sheets/google-sheets";
import { syncCompanySheet } from "@/lib/sheets/sync";
import { receiveSheetProject } from "../_lib/receive";
import * as v from "@/lib/validate";
import type { ActionFormResult } from "@/components/ui/ActionForm";

export async function resyncCompanySheet(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  assertCan(actor, "master.edit", null);
  const companyId = Number(fd.get("companyId"));
  if (!Number.isSafeInteger(companyId) || companyId <= 0) return { ok: false, error: "会社が正しくありません" };
  const creds = sheetsCredentialsFromEnv();
  if (!creds) return { ok: false, error: "スプレッドシートを読むためのアカウントが設定されていません" };
  // 管理者が押したときは、大きく崩れた日の守りを越えて職制DB にも反映する
  const result = await syncCompanySheet(companyId, createGoogleTaskSheetSource(creds), { forceLinks: true });
  revalidatePath(`/company/${companyId}`);
  revalidatePath("/"); // ホームの「会社のプロジェクト」
  if (!result.ok) return { ok: false, error: `読み込めませんでした。前の内容のままです（${result.error}）` };
  const c = result.counts;
  const linkNote = result.links?.status === "failed" ? `。職制DB への反映は失敗しました（${result.links.error ?? ""}）` : "";
  return { ok: true, message: `読み込みました（プロジェクト ${c.projects}・タスク ${c.tasks}・完了・停止 ${c.archivedTasks}）${linkNote}` };
}

/**
 * 会社DB のプロジェクトを職制DB で受ける（仮想プロジェクトを作る。app/company/_lib/receive.ts）。
 * requireActor → 入力の検証 → receiveSheetProject の中で company.linkProject を確かめる。
 */
export async function receiveSheetProjectAction(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  try {
    const companyId = v.id(fd, "companyId", "会社");
    const pjId = v.text(fd, "pjId", "PJ ID", { max: 100 });
    const ownerMemberId = v.optionalInt(fd, "ownerMemberId", "主", { min: 1 });
    const r = await receiveSheetProject(actor, { companyId, pjId, ownerMemberId });
    revalidatePath(`/company/${companyId}`);
    revalidatePath("/db/[code]", "page");
    revalidatePath("/");
    return { ok: true, message: r.orders > 0 ? `受けました（オーダー ${r.orders} 件）` : "受けました" };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    throw err;
  }
}
