/**
 * 月表示カレンダー（サーバコンポーネント）。月曜始まり。予定はクリックで該当ページへ。
 * 予定は ../_lib/calendar.ts の loadCalendarEvents で作る（見られるプロジェクトのものだけ）。
 */
import Link from "next/link";
import { CaretLeft, CaretRight } from "@phosphor-icons/react/dist/ssr";
import { addDays, mondayOf, parseIsoDate } from "@/lib/dates";
import { JP_HOLIDAYS } from "@/lib/holidays-data";
import type { CalendarEvent } from "../_lib/calendar";

const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];

export function MonthCalendar({
  month,
  events,
  today,
  hrefFor,
  showGoogleLegend = false,
}: {
  /** 'YYYY-MM' */
  month: string;
  events: CalendarEvent[];
  today: string;
  /** 別の月へのリンク。 */
  hrefFor: (month: string) => string;
  /** Google カレンダーの予定を重ねているときだけ凡例に出す。 */
  showGoogleLegend?: boolean;
}) {
  const first = `${month}-01`;
  const d = parseIsoDate(first);
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
  const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const start = mondayOf(first);
  const lastOfMonth = addDays(`${next}-01`, -1);
  const end = addDays(mondayOf(lastOfMonth), 6);
  const days: string[] = [];
  for (let x = start; x <= end; x = addDays(x, 1)) days.push(x);
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const l = byDay.get(e.date);
    if (l) l.push(e);
    else byDay.set(e.date, [e]);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={hrefFor(prev)} className="btn btn-secondary btn-sm" aria-label="前の月" scroll={false}>
          <CaretLeft size={16} />
        </Link>
        <h3 className="num min-w-36 text-center">
          {Number(month.slice(0, 4))}年{Number(month.slice(5, 7))}月
        </h3>
        <Link href={hrefFor(next)} className="btn btn-secondary btn-sm" aria-label="次の月" scroll={false}>
          <CaretRight size={16} />
        </Link>
        <Link href={hrefFor(today.slice(0, 7))} className="btn btn-ghost btn-sm" scroll={false}>
          今月
        </Link>
        <div className="ml-auto flex flex-wrap gap-2 text-xs">
          <span className="hub-cal-ev hub-cal-ev-task">タスクの締め切り</span>
          <span className="hub-cal-ev hub-cal-ev-overdue">締め切り超過</span>
          <span className="hub-cal-ev hub-cal-ev-meeting">議事録</span>
          <span className="hub-cal-ev hub-cal-ev-project">プロジェクトの終了日</span>
          {showGoogleLegend ? <span className="hub-cal-ev hub-cal-ev-google">Google カレンダー</span> : null}
        </div>
      </div>
      <div className="hub-cal" role="grid" aria-label={`${month} のカレンダー`}>
        {WEEKDAYS.map((w) => (
          <div key={w} className="hub-cal-head" role="columnheader">
            {w}
          </div>
        ))}
        {days.map((day, i) => {
          const off = i % 7 >= 5 || Object.hasOwn(JP_HOLIDAYS, day);
          const list = byDay.get(day) ?? [];
          return (
            <div
              key={day}
              role="gridcell"
              className={`hub-cal-cell ${day.slice(0, 7) !== month ? "is-out" : ""} ${off ? "is-off" : ""} ${day === today ? "is-today" : ""}`}
            >
              <div className="hub-cal-date">
                <span>{Number(day.slice(8, 10))}</span>
                {Object.hasOwn(JP_HOLIDAYS, day) ? <span className="truncate">{JP_HOLIDAYS[day]}</span> : null}
              </div>
              {list.map((e) =>
                e.external ? (
                  <a key={e.key} href={e.href} target="_blank" rel="noopener noreferrer" className={`hub-cal-ev hub-cal-ev-${e.kind}`} title={e.title}>
                    {e.label}
                  </a>
                ) : (
                  <Link key={e.key} href={e.href} className={`hub-cal-ev hub-cal-ev-${e.kind}`} title={e.title}>
                    {e.label}
                  </Link>
                ),
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
