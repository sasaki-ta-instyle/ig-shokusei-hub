/**
 * 毎朝の通知（POST /api/cron/notify。サーバの crontab が平日も休日も毎朝 9:30 に呼び、土日・祝日はここで止める）。
 * ログインの代わりにヘッダ X-Cron-Secret（= CRON_SECRET）で通す。無い・違う → 401、env が無い → 503。
 * ?dryRun=1 で送らずに中身（preview）と送らない人（skipped）を返す。dryRun のときだけ ?today=YYYY-MM-DD で日付を変えて確かめられる。
 * env NOTIFY_ONLY（handle のカンマ区切り）があれば、その人たちにだけ送る（lib/notify/only）。
 * 送るには SLACK_BOT_TOKEN が要る（dryRun 以外で無ければ 503）。リンク先は APP_ORIGIN ＋ basePath。
 */
import { withBasePath } from "@/lib/base-path";
import { cronGate } from "@/lib/cron-auth";
import { isNotifyDay } from "@/lib/notify/digest";
import { parseNotifyOnly } from "@/lib/notify/only";
import { runNotify } from "@/lib/notify/run";
import { loadWorkRules } from "@/lib/pl/queries";
import { isoDate, parseDate, todayJst } from "@/lib/onoff/dates";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  const denied = cronGate(req, "CRON_SECRET", "x-cron-secret");
  if (denied) return denied;
  const sp = new URL(req.url).searchParams;
  const dryRun = sp.get("dryRun") === "1";
  let today = todayJst();
  if (sp.has("today")) {
    if (!dryRun) return Response.json({ error: "today は dryRun=1 のときだけ使えます" }, { status: 400 });
    const d = parseDate(sp.get("today"));
    if (!d) return Response.json({ error: "today は YYYY-MM-DD で指定してください" }, { status: 400 });
    today = d;
  }
  const rules = await loadWorkRules();
  if (!isNotifyDay(today, rules)) return Response.json({ skipped: "holiday", today: isoDate(today) });
  const token = process.env.SLACK_BOT_TOKEN?.trim() || undefined;
  if (!dryRun && !token) return Response.json({ error: "SLACK_BOT_TOKEN が設定されていません" }, { status: 503 });
  const origin = process.env.APP_ORIGIN?.trim().replace(/\/+$/, "") || new URL(req.url).origin;
  const result = await runNotify({ dryRun, today, rules, url: (path) => `${origin}${withBasePath(path)}`, token, only: parseNotifyOnly(process.env.NOTIFY_ONLY) });
  return Response.json(result);
}

export const POST = handle;
export const GET = handle;
