/**
 * 会社DB の毎朝の読み込み（POST /api/cron/sheet-sync、GET も可。サーバの crontab が毎朝 8:00 に呼ぶ。営業日の判定はしない）。
 * ログインの代わりにヘッダ X-Cron-Secret（= CRON_SECRET）で通す。無い・違う → 401、env が無い → 503。
 * タスク表のスプレッドシート ID が入っている会社（アーカイブ除く）を全部読む（lib/sheets/sync.ts）。
 * ?dryRun=1 は書き込まずに件数・未一致の名前・警告を返す。
 * Google の env（GOOGLE_SHEETS_SA_EMAIL・GOOGLE_SHEETS_SA_PRIVATE_KEY）が無ければ 503 で、DB には何も書かない。
 * 1 社の失敗はその会社の写しを残して記録し、ほかの会社は続ける。
 */
import { cronGate } from "@/lib/cron-auth";
import { createGoogleTaskSheetSource, sheetsCredentialsFromEnv } from "@/lib/sheets/google-sheets";
import { companiesWithSheet, syncCompanySheet } from "@/lib/sheets/sync";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  const denied = cronGate(req, "CRON_SECRET", "x-cron-secret");
  if (denied) return denied;
  const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";
  const creds = sheetsCredentialsFromEnv();
  if (!creds) {
    return Response.json({ error: "GOOGLE_SHEETS_SA_EMAIL / GOOGLE_SHEETS_SA_PRIVATE_KEY が設定されていません" }, { status: 503 });
  }
  const source = createGoogleTaskSheetSource(creds);
  const companies = await companiesWithSheet();
  const results = [];
  for (const c of companies) {
    const r = await syncCompanySheet(c.id, source, { dryRun });
    results.push({ name: c.name, ...r });
  }
  return Response.json({ ok: results.every((r) => r.ok), dryRun, results });
}

export const POST = handle;
export const GET = handle;
