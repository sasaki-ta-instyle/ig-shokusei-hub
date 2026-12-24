/**
 * カレンダー（spec §5 /calendar）：月表示。タスクの締め切り・議事録・プロジェクトの終了日。クリックで該当ページへ。
 * 見られるプロジェクトのものだけ。職制で絞れる（?shokusei=）。月は ?month=YYYY-MM。
 */
import "@/app/p/_components/hub.css";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { requireActorPage } from "@/lib/session";
import { todayIso } from "@/lib/dates";
import { idParam, loadMasters, param } from "@/app/p/_lib/data";
import { calendarRange, loadCalendarEvents, parseMonth } from "@/app/p/_lib/calendar";
import { Filters } from "@/app/p/_components/Filters";
import { MonthCalendar } from "@/app/p/_components/MonthCalendar";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db, schema } from "@/db/client";
import { getAuthMode } from "@/lib/auth-mode";
import { googleConfig, GoogleCalendarError, listPrimaryEvents } from "@/lib/google";
import { openSecret } from "@/lib/secret-box";
import { sortCalendarEvents, type CalendarEvent } from "@/app/p/_lib/calendar";
import { CalendarSync } from "./CalendarSync";
import { nameWithExternal } from "@/lib/master-labels";

export const metadata: Metadata = { title: "カレンダー | 職制ハブ", openGraph: { title: "カレンダー | 職制ハブ" } };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActorPage();
  const sp = await searchParams;
  const today = todayIso();
  const month = parseMonth(param(sp, "month"), today);
  const shokuseiId = idParam(param(sp, "shokusei"));
  const memberId = idParam(param(sp, "member"));
  const masters = await loadMasters();
  const range = calendarRange(month);
  const hubEvents = await loadCalendarEvents(actor, { shokuseiId, memberId }, range, today);

  // ── Google カレンダー連携（自分の分だけ）──
  const [me] = await db
    .select({ feedToken: schema.members.calendarFeedToken, refresh: schema.members.googleRefreshToken })
    .from(schema.members)
    .where(eq(schema.members.id, actor.id));
  const googleMode = getAuthMode() === "google";
  const gconf = googleMode ? googleConfig() : null;
  let googleEvents: CalendarEvent[] = [];
  let googleError: string | null = null;
  const refresh = gconf && me?.refresh ? openSecret(me.refresh) : null;
  if (gconf && me?.refresh) {
    if (!refresh) googleError = "保存した接続情報を読めませんでした。つなぎ直してください";
    else {
      try {
        googleEvents = (await listPrimaryEvents(gconf, refresh, range)).map((g) => ({
          key: `g${g.id}`,
          date: g.date,
          kind: "google" as const,
          label: g.time ? `${g.time} ${g.title}` : g.title,
          title: `Google カレンダー：${g.title}`,
          href: g.url ?? "https://calendar.google.com/",
          external: true,
        }));
      } catch (err) {
        if (!(err instanceof GoogleCalendarError)) throw err;
        googleError = err.message;
      }
    }
  }
  const events = sortCalendarEvents([...hubEvents, ...googleEvents]);
  const h = await headers();
  const origin =
    process.env.APP_ORIGIN?.trim().replace(/\/+$/, "") || `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const feedUrl = me?.feedToken ? `${origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/calendar/feed/${me.feedToken}.ics` : null;
  const gcalStatus = param(sp, "gcal");
  const hrefFor = (m: string) => {
    const q = new URLSearchParams({ month: m });
    if (shokuseiId) q.set("shokusei", String(shokuseiId));
    if (memberId) q.set("member", String(memberId));
    return `/calendar?${q.toString()}`;
  };
  return (
    <div className="hub-page">
      <div>
        <PageHeader eyebrow="CALENDAR" title="カレンダー" description="タスクの締め切り・議事録・プロジェクトの終了日。押すとそのページを開きます。" />
        <Filters
          fields={[
            { name: "shokusei", label: "職制", placeholder: "すべて", options: masters.shokusei.map((s) => ({ value: String(s.id), label: s.name })) },
            { name: "member", label: "メンバー", placeholder: "すべて", options: masters.members.map((m) => ({ value: String(m.id), label: nameWithExternal(m.name, m.isExternal) })) },
          ]}
        />
      </div>
      <CalendarSync
        feedUrl={feedUrl}
        googleMode={googleMode && gconf !== null}
        googleConnected={Boolean(me?.refresh)}
        googleError={googleError}
        gcalStatus={gcalStatus}
      />
      <MonthCalendar month={month} events={events} today={today} hrefFor={hrefFor} showGoogleLegend={googleEvents.length > 0} />
    </div>
  );
}
