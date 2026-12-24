/**
 * GET /api/calendar/feed/<token>.ics  そのメンバーが見られる予定の iCal フィード（Google カレンダーの「URL で追加」用）。
 * ログインは要らない（middleware の例外）。URL の秘密トークンでメンバーを決め、権限はそのメンバーのもの（authz）。
 * 範囲は 90 日前〜1 年先。トークンはカレンダー画面で発行・作り直しができる（作り直すと古い URL は使えなくなる）。
 */
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { loadCalendarEvents, type CalendarEvent } from "@/app/p/_lib/calendar";
import { addDays, todayIso } from "@/lib/dates";
import { buildIcal } from "@/lib/ical";
import { loadActor } from "@/lib/session";

const KIND_PREFIX: Record<CalendarEvent["kind"], string> = { task: "締切", overdue: "締切", done: "完了", meeting: "議事録", project: "終了", google: "予定" };

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token.replace(/\.ics$/, "");
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return new Response("not found", { status: 404 });
  const [m] = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(and(eq(schema.members.calendarFeedToken, token), isNull(schema.members.archivedAt)))
    .limit(1);
  // フィードは役割どおりの見え方（管理者でも全職制の予定は出さない）
  const actor = m ? await loadActor(m.id, null) : null;
  // 外部の人にはカレンダーを出さない（トークンがあっても）
  if (!actor || actor.isExternal) return new Response("not found", { status: 404 });

  const today = todayIso();
  const events = await loadCalendarEvents(actor, {}, { from: addDays(today, -90), to: addDays(today, 365) }, today);
  const origin = process.env.APP_ORIGIN?.trim().replace(/\/+$/, "") || new URL(req.url).origin;
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const body = buildIcal({
    name: "職制ハブ",
    now: new Date(),
    events: events.map((e) => ({
      uid: `${e.key}@ig-shokusei-hub`,
      date: e.date,
      summary: e.kind === "project" ? e.label : `[${KIND_PREFIX[e.kind]}] ${e.label}`,
      description: e.title,
      url: `${origin}${base}${e.href}`,
    })),
  });
  return new Response(body, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "private, max-age=300",
      "x-robots-tag": "noindex",
    },
  });
}
