"use server";
/**
 * 管理 → 組織図（Server Actions）：読み込み元のスプレッドシートの設定と「スプレッドシートから読み直す」。
 * どちらも requireActor → assertCan(actor, "master.edit") → 入力検証の順に通す（管理者だけ）。
 * 読み込み本体は lib/org/sync.ts（失敗したら前の組織図を残す）。
 */
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db/client";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";
import { createGoogleSheetsGridFetcher, sheetsCredentialsFromEnv } from "@/lib/sheets/google-sheets";
import { parseOrgSource } from "@/lib/org/source";
import { ORG_CHART_ID, syncOrgChart } from "@/lib/org/sync";
import type { ActionResult } from "./actions";

async function guard() {
  const actor = await requireActor();
  assertCan(actor, "master.edit", null);
  return actor;
}

function revalidateOrg() {
  revalidatePath("/admin");
  revalidatePath("/org");
  revalidatePath("/", "layout"); // サイドバー・ガントの職制の色
}

export async function saveOrgSource(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  await guard();
  const raw = fd.get("sourceUrl");
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text.length > 2000) return { ok: false, error: "URL が長すぎます" };
  if (text === "") {
    await db
      .insert(schema.orgChart)
      .values({ id: ORG_CHART_ID, spreadsheetId: null, sheetGid: null })
      .onConflictDoUpdate({ target: schema.orgChart.id, set: { spreadsheetId: null, sheetGid: null } });
    revalidateOrg();
    return { ok: true, message: "読み込み元を外しました（組織図は残っています）" };
  }
  const source = parseOrgSource(text);
  if (!source) return { ok: false, error: "スプレッドシートの URL（…/spreadsheets/d/〈ID〉/edit…）を貼ってください" };
  await db
    .insert(schema.orgChart)
    .values({ id: ORG_CHART_ID, spreadsheetId: source.spreadsheetId, sheetGid: source.gid })
    .onConflictDoUpdate({ target: schema.orgChart.id, set: { spreadsheetId: source.spreadsheetId, sheetGid: source.gid } });
  revalidateOrg();
  return {
    ok: true,
    message: source.gid === null ? "保存しました（表示中の先頭のタブを読みます）" : `保存しました（タブ gid=${source.gid} を読みます）`,
  };
}

export async function resyncOrgChart(): Promise<ActionResult> {
  await guard();
  const creds = sheetsCredentialsFromEnv();
  if (!creds) return { ok: false, error: "ロボット用のアカウント（GOOGLE_SHEETS_SA_EMAIL・GOOGLE_SHEETS_SA_PRIVATE_KEY）が設定されていません" };
  const result = await syncOrgChart(createGoogleSheetsGridFetcher(creds));
  revalidateOrg();
  if (!result.ok) return { ok: false, error: `読み込めませんでした。前の組織図のままです（${result.error}）` };
  const colored = result.colored.length > 0 ? `。職制の色を入れました：${result.colored.map((c) => `${c.name} → ${c.color}`).join("、")}` : "";
  return {
    ok: true,
    message: `「${result.title}」を読み込みました（部門 ${result.divisions}・職制 ${result.units}・${result.people} 人・注意 ${result.warnings.length} 件）${colored}`,
  };
}
