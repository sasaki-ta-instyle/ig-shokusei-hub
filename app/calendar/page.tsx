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

export const metadata: Metadata = { title: "カレンダー | 職制ハブ", openGraph: { title: "カレンダー | 職制ハブ" } };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActorPage();
  const sp = await searchParams;
  const today = todayIso();
  const month = parseMonth(param(sp, "month"), today);
  const shokuseiId = idParam(param(sp, "shokusei"));
  const memberId = idParam(param(sp, "member"));
  const masters = await loadMasters();
  const events = await loadCalendarEvents(actor, { shokuseiId, memberId }, calendarRange(month), today);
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
            { name: "member", label: "メンバー", placeholder: "すべて", options: masters.members.map((m) => ({ value: String(m.id), label: m.name })) },
          ]}
        />
      </div>
      <MonthCalendar month={month} events={events} today={today} hrefFor={hrefFor} />
    </div>
  );
}
