/**
 * バックアップ用データ（GET /api/onoff/cron/backup-data）。Google スプレッドシート側の Apps Script（backup-apps-script.gs）が毎日取りに来て上書きする。
 * 返す形は {at, sheets: {シート名: string[][]}}（ig-onoff と同じ）。ヘッダ X-Backup-Token（= ONOFF_BACKUP_TOKEN）で通す。無い・違う → 401、env が無い → 503。
 * 現場フォームのトークンは含めない。
 */
import { withBasePath } from "@/lib/base-path";
import { backupSheets } from "@/lib/onoff/backup";
import { loadBackupInput } from "@/lib/onoff/backup-load";
import { cronGate } from "@/lib/onoff/cron-auth";
import { todayJst } from "@/lib/onoff/dates";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = cronGate(req, "ONOFF_BACKUP_TOKEN", "x-backup-token");
  if (denied) return denied;
  const origin = process.env.APP_ORIGIN?.trim().replace(/\/+$/, "") || new URL(req.url).origin;
  const now = new Date();
  const sheets = backupSheets(await loadBackupInput(), (id) => `${origin}${withBasePath(`/onoff/cases/${id}`)}`, todayJst(), now);
  return Response.json({ at: now.toISOString(), sheets }, { headers: { "Cache-Control": "no-store" } });
}
