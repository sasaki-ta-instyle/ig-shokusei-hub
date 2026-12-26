/**
 * 職制ハブ → Notion の写し（POST /api/cron/notion-sync、GET も可。サーバの crontab が呼ぶ。lib/notion/sync.ts）。
 * ログインの代わりにヘッダ X-Cron-Secret（= CRON_SECRET）で通す。無い・違う → 401、env が無い → 503。
 * env：NOTION_TOKEN（内部インテグレーション）・NOTION_PARENT_PAGE_ID（写し先の親ページ。インテグレーションを接続しておく）・APP_ORIGIN（リンク先）。
 * どれかが無ければ 503 で、何も書かない。?dryRun=1 は Notion にも DB にも書かずに、作る・直す・消すの件数を返す。
 */
import { cronGate } from "@/lib/cron-auth";
import { createNotionClient, notionPageId } from "@/lib/notion/client";
import { runNotionSync } from "@/lib/notion/sync";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  const denied = cronGate(req, "CRON_SECRET", "x-cron-secret");
  if (denied) return denied;
  const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";
  const token = process.env.NOTION_TOKEN?.trim();
  const parentPageId = notionPageId(process.env.NOTION_PARENT_PAGE_ID?.trim());
  const origin = process.env.APP_ORIGIN?.trim().replace(/\/+$/, "");
  if (!token || !parentPageId || !origin) {
    return Response.json({ error: "NOTION_TOKEN / NOTION_PARENT_PAGE_ID / APP_ORIGIN のどれかが設定されていません" }, { status: 503 });
  }
  const result = await runNotionSync({ port: createNotionClient(token), parentPageId, origin, dryRun });
  return Response.json(result);
}

export const POST = handle;
export const GET = handle;
