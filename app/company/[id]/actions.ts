"use server";
/**
 * 会社DB の「今すぐ読み込む」（Server Action）。毎朝 8:00 の読み込み（/api/cron/sheet-sync）と同じ処理を、その会社だけ今すぐ走らせる。
 * requireActor → assertCan(actor, "master.edit")（管理者だけ）→ 会社 ID の検証 の順に通す。
 * スプレッドシートは読むだけ（lib/sheets/google-sheets.ts は readonly のスコープと GET だけ）。失敗したら前の写しを残す（lib/sheets/sync.ts）。
 */
import { revalidatePath } from "next/cache";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";
import { createGoogleSheetsFetcher, sheetsCredentialsFromEnv } from "@/lib/sheets/google-sheets";
import { syncCompanySheet } from "@/lib/sheets/sync";
import type { ActionFormResult } from "@/components/ui/ActionForm";

export async function resyncCompanySheet(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  assertCan(actor, "master.edit", null);
  const companyId = Number(fd.get("companyId"));
  if (!Number.isSafeInteger(companyId) || companyId <= 0) return { ok: false, error: "会社が正しくありません" };
  const creds = sheetsCredentialsFromEnv();
  if (!creds) return { ok: false, error: "スプレッドシートを読むためのアカウントが設定されていません" };
  const result = await syncCompanySheet(companyId, createGoogleSheetsFetcher(creds));
  revalidatePath(`/company/${companyId}`);
  revalidatePath("/"); // ホームの「会社のプロジェクト」
  if (!result.ok) return { ok: false, error: `読み込めませんでした。前の内容のままです（${result.error}）` };
  const c = result.counts;
  return { ok: true, message: `読み込みました（プロジェクト ${c.projects}・タスク ${c.tasks}・完了・停止 ${c.archivedTasks}）` };
}
