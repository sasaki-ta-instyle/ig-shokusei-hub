/**
 * 週次通知（POST /api/onoff/cron/weekly-notify。?dryRun=1 で送らずに中身だけ返す）。
 * ログインの代わりにヘッダ X-Cron-Secret（= ONOFF_CRON_SECRET）で通す。無い・違う → 401、env が無い → 503。
 * 送るには SLACK_BOT_TOKEN が要る（dryRun 以外で無ければ 503）。リンク先は APP_ORIGIN ＋ basePath ＋ /onoff。
 */
import { withBasePath } from "@/lib/base-path";
import { cronGate } from "@/lib/onoff/cron-auth";
import { runWeeklyNotify } from "@/lib/onoff/weekly-notify-run";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  const denied = cronGate(req, "ONOFF_CRON_SECRET", "x-cron-secret");
  if (denied) return denied;
  const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";
  const token = process.env.SLACK_BOT_TOKEN?.trim() || undefined;
  if (!dryRun && !token) return Response.json({ error: "SLACK_BOT_TOKEN が設定されていません" }, { status: 503 });
  const origin = process.env.APP_ORIGIN?.trim().replace(/\/+$/, "") || new URL(req.url).origin;
  const result = await runWeeklyNotify({ dryRun, homeUrl: `${origin}${withBasePath("/onoff")}`, token });
  return Response.json(result);
}

export const POST = handle;
export const GET = handle;
