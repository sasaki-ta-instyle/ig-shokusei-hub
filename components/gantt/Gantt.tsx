"use client";
/**
 * ガント（自前実装・CSS で配置）。行の階層は 職制 → プロジェクト → タスク（折りたたみ可）。
 * - 拡大：日／週／月（URL の ?zoom= に保持できる）
 * - 今日線、土日祝の背景、締め切り超過は赤
 * - バーのドラッグで移動・両端のドラッグで伸縮（editable の行だけ。保存先の API が assertCan で再判定する）
 * - 横スクロールしても左の名前列は固定（position: sticky）
 * 行は ./rows.ts の buildGanttRows で作る。
 */
import "./gantt.css";
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CaretDown, CaretRight } from "@phosphor-icons/react";
import { addDays, parseIsoDate } from "@/lib/dates";
import { JP_HOLIDAYS } from "@/lib/holidays-data";
import { withBasePath } from "@/lib/base-path";
import type { GanttRow } from "./rows";
import { ItemIcon } from "@/components/ui/ItemIcon";
import { Badge } from "@/components/ui/Badge";
import { EXTERNAL_LABEL } from "@/lib/master-labels";
import { orgColorClass, shokuseiColorKey } from "@/lib/org/colors";

export type GanttZoom = "day" | "week" | "month";
const ZOOMS: { key: GanttZoom; label: string; ppd: number }[] = [
  { key: "day", label: "日", ppd: 32 },
  { key: "week", label: "週", ppd: 12 },
  { key: "month", label: "月", ppd: 4 },
];
const ROW_H = 36;
const DAY_MS = 86_400_000;

function diffDays(a: string, b: string): number {
  return Math.round((parseIsoDate(b).getTime() - parseIsoDate(a).getTime()) / DAY_MS);
}
function dow(iso: string): number {
  return parseIsoDate(iso).getUTCDay();
}
function startOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}
function endOfMonth(iso: string): string {
  const d = parseIsoDate(startOfMonth(iso));
  return addDays(`${new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10)}`, -1);
}
function mondayOnOrBefore(iso: string): string {
  const w = dow(iso) || 7;
  return addDays(iso, -(w - 1));
}
function isHoliday(iso: string): boolean {
  return Object.hasOwn(JP_HOLIDAYS, iso);
}
function md(iso: string): string {
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

type Drag = {
  key: string;
  mode: "move" | "start" | "end";
  originX: number;
  start: string;
  end: string;
  moved: boolean;
};

export function Gantt({
  rows,
  today,
  initialZoom = "week",
  syncZoomToUrl = false,
  emptyLabel = "表示するものがありません",
  maxHeight = "70vh",
  toolbarExtra,
}: {
  rows: GanttRow[];
  today: string;
  initialZoom?: GanttZoom;
  /** true なら拡大の切り替えを URL の ?zoom= に書く。 */
  syncZoomToUrl?: boolean;
  emptyLabel?: string;
  maxHeight?: string;
  /** ツールバーに足す操作（プロジェクトの並びなど）。 */
  toolbarExtra?: ReactNode;
}) {
  const router = useRouter();
  const [zoom, setZoom] = useState<GanttZoom>(initialZoom);
  const ppd = ZOOMS.find((z) => z.key === zoom)!.ppd;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [override, setOverride] = useState<Record<string, { start: string; end: string }>>({});
  const [drag, setDrag] = useState<Drag | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // 再読込で新しい行が来たら、ドラッグ中の仮の位置を捨てる
  const [prevRows, setPrevRows] = useState(rows);
  if (prevRows !== rows) {
    setPrevRows(rows);
    setOverride({});
  }

  const rangeOf = (r: GanttRow) => {
    const o = override[r.key];
    if (o) return o;
    if (drag && drag.key === r.key) return { start: drag.start, end: drag.end };
    return r.start && r.end ? { start: r.start, end: r.end } : null;
  };

  // 表示する期間：全行の日付 ＋ 今日、前後に余白
  const { from, to } = useMemo(() => {
    let min = today;
    let max = today;
    for (const r of rows) {
      if (r.start && r.start < min) min = r.start;
      if (r.end && r.end > max) max = r.end;
    }
    let f = addDays(min, -7);
    let t = addDays(max, 21);
    if (diffDays(f, t) < 56) t = addDays(f, 56);
    if (zoom === "month") {
      f = startOfMonth(f);
      t = endOfMonth(t);
    } else {
      f = mondayOnOrBefore(f);
    }
    return { from: f, to: t };
  }, [rows, today, zoom]);

  const totalDays = diffDays(from, to) + 1;
  const width = totalDays * ppd;
  const days = useMemo(() => Array.from({ length: totalDays }, (_, i) => addDays(from, i)), [from, totalDays]);

  const months = useMemo(() => {
    const out: { label: string; left: number; width: number }[] = [];
    let i = 0;
    while (i < days.length) {
      const ym = days[i].slice(0, 7);
      let j = i;
      while (j < days.length && days[j].slice(0, 7) === ym) j++;
      out.push({ label: `${Number(ym.slice(0, 4))}年${Number(ym.slice(5, 7))}月`, left: i * ppd, width: (j - i) * ppd });
      i = j;
    }
    return out;
  }, [days, ppd]);

  // 折りたたまれた親の子は出さない
  const visibleRows = useMemo(() => {
    const parent = new Map(rows.map((r) => [r.key, r.parentKey]));
    const hidden = (r: GanttRow) => {
      let p = r.parentKey;
      while (p) {
        if (collapsed.has(p)) return true;
        p = parent.get(p) ?? null;
      }
      return false;
    };
    return rows.filter((r) => !hidden(r));
  }, [rows, collapsed]);
  const hasChildren = useMemo(() => new Set(rows.map((r) => r.parentKey).filter((x): x is string => x !== null)), [rows]);

  // 今日が見える位置までスクロール（拡大を変えたときも）
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollLeft = Math.max(0, (diffDays(from, today) - 7) * ppd);
  }, [zoom, from, today, ppd]);

  function changeZoom(z: GanttZoom) {
    setZoom(z);
    if (syncZoomToUrl) {
      const url = new URL(window.location.href);
      url.searchParams.set("zoom", z);
      window.history.replaceState(null, "", url.toString());
    }
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>, r: GanttRow, mode: Drag["mode"]) {
    if (!r.editable) return;
    const range = rangeOf(r);
    if (!range) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setMessage(null);
    setDrag({ key: r.key, mode, originX: e.clientX, start: range.start, end: range.end, moved: false });
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>, r: GanttRow) {
    if (!drag || drag.key !== r.key) return;
    const base = override[r.key] ?? (r.start && r.end ? { start: r.start, end: r.end } : null);
    if (!base) return;
    const delta = Math.round((e.clientX - drag.originX) / ppd);
    let start = base.start;
    let end = base.end;
    if (drag.mode === "move") {
      start = addDays(base.start, delta);
      end = addDays(base.end, delta);
    } else if (drag.mode === "start") {
      start = addDays(base.start, delta);
      if (start > end) start = end;
    } else {
      end = addDays(base.end, delta);
      if (end < start) end = start;
    }
    if (start !== drag.start || end !== drag.end) setDrag({ ...drag, start, end, moved: drag.moved || delta !== 0 });
  }

  async function onPointerUp(r: GanttRow) {
    if (!drag || drag.key !== r.key) return;
    const d = drag;
    setDrag(null);
    const base = override[r.key] ?? (r.start && r.end ? { start: r.start, end: r.end } : null);
    if (!d.moved || !base || (base.start === d.start && base.end === d.end)) return;
    setOverride((o) => ({ ...o, [r.key]: { start: d.start, end: d.end } }));
    const path = r.kind === "task" ? `/api/tasks/${r.entityId}` : `/api/projects/${r.entityId}`;
    const body = r.kind === "task" ? { startDate: d.start, dueDate: d.end } : { startDate: d.start, endDate: d.end };
    let res: Response | null = null;
    try {
      res = await fetch(withBasePath(path), {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      res = null;
    }
    if (res?.ok) {
      setMessage({ ok: true, text: `「${r.label}」を ${md(d.start)} → ${md(d.end)} にしました` });
      router.refresh();
    } else {
      const j = res ? ((await res.json().catch(() => null)) as { error?: string } | null) : null;
      setOverride((o) => {
        const n = { ...o };
        delete n[r.key];
        return n;
      });
      setMessage({
        ok: false,
        text: res?.status === 403 ? "この行を動かす権限がありません" : (j?.error ?? "保存できませんでした"),
      });
    }
  }

  const todayLeft = diffDays(from, today) * ppd;

  return (
    <div className="gantt-root">
      <div className="gantt-toolbar">
        <div className="tabs" role="tablist" aria-label="拡大">
          {ZOOMS.map((z) => (
            <button
              key={z.key}
              type="button"
              role="tab"
              aria-selected={zoom === z.key}
              className="tab"
              onClick={() => changeZoom(z.key)}
            >
              {z.label}
            </button>
          ))}
        </div>
        {toolbarExtra}
        <div className="gantt-legend text-xs text-muted">
          <span><i className="gantt-swatch gantt-bar-project" />プロジェクト</span>
          <span><i className="gantt-swatch gantt-bar-task" />タスク</span>
          <span><i className="gantt-swatch gantt-bar-done" />完了</span>
          <span><i className="gantt-swatch gantt-bar-overdue" />締め切り超過</span>
        </div>
        {message ? (
          <span role="status" className={`text-xs ${message.ok ? "text-[var(--color-badge-success-fg)]" : "text-error"}`}>
            {message.text}
          </span>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">{emptyLabel}</div>
      ) : (
        <div className="gantt-scroll" ref={scrollRef} style={{ maxHeight }}>
          <div className="gantt-canvas" style={{ width: `calc(var(--gantt-label-w) + ${width}px)` }}>
            {/* 見出し */}
            <div className="gantt-head">
              <div className="gantt-label gantt-head-label">名前</div>
              <div className="gantt-head-lane" style={{ width }}>
                <div className="gantt-head-row">
                  {months.map((m) => (
                    <div key={m.label} className="gantt-month" style={{ left: m.left, width: m.width }}>
                      <span>{m.width >= 48 ? m.label : ""}</span>
                    </div>
                  ))}
                </div>
                <div className="gantt-head-row">
                  {zoom === "day"
                    ? days.map((d, i) => (
                        <div
                          key={d}
                          className={`gantt-day ${dow(d) === 0 || dow(d) === 6 || isHoliday(d) ? "is-off" : ""} ${d === today ? "is-today" : ""}`}
                          style={{ left: i * ppd, width: ppd }}
                          title={isHoliday(d) ? JP_HOLIDAYS[d] : undefined}
                        >
                          {Number(d.slice(8, 10))}
                        </div>
                      ))
                    : zoom === "week"
                      ? days.map((d, i) =>
                          dow(d) === 1 ? (
                            <div key={d} className="gantt-day" style={{ left: i * ppd, width: ppd * 7 }}>
                              {md(d)}
                            </div>
                          ) : null,
                        )
                      : null}
                </div>
              </div>
            </div>

            <div className="gantt-body">
              {/* 土日祝の背景と今日線 */}
              <div className="gantt-bg" style={{ width, height: visibleRows.length * ROW_H }} aria-hidden>
                {days.map((d, i) =>
                  dow(d) === 0 || dow(d) === 6 || isHoliday(d) ? (
                    <div key={d} className="gantt-off" style={{ left: i * ppd, width: ppd }} />
                  ) : null,
                )}
                {todayLeft >= 0 && todayLeft <= width ? (
                  <div className="gantt-today" style={{ left: todayLeft + ppd / 2 }} />
                ) : null}
              </div>

              {visibleRows.map((r) => {
                const range = rangeOf(r);
                const left = range ? diffDays(from, range.start) * ppd : 0;
                const w = range ? (diffDays(range.start, range.end) + 1) * ppd : 0;
                const tone = r.kind === "group" || r.derived
                  ? "gantt-bar-derived"
                  : r.overdue
                    ? "gantt-bar-overdue"
                    : r.done
                      ? "gantt-bar-done"
                      : r.kind === "project"
                        ? "gantt-bar-project"
                        : "gantt-bar-task";
                const dragging = drag?.key === r.key;
                return (
                  <div key={r.key} className={`gantt-row gantt-row-${r.kind}`} style={{ height: ROW_H }}>
                    <div className="gantt-label" style={{ paddingLeft: 8 + r.depth * 16 }}>
                      {hasChildren.has(r.key) ? (
                        <button
                          type="button"
                          className="gantt-caret"
                          aria-label={collapsed.has(r.key) ? "開く" : "閉じる"}
                          aria-expanded={!collapsed.has(r.key)}
                          onClick={() =>
                            setCollapsed((s) => {
                              const n = new Set(s);
                              if (n.has(r.key)) n.delete(r.key);
                              else n.add(r.key);
                              return n;
                            })
                          }
                        >
                          {collapsed.has(r.key) ? <CaretRight size={16} /> : <CaretDown size={16} />}
                        </button>
                      ) : (
                        <span className="gantt-caret-space" />
                      )}
                      {r.icon ? <ItemIcon icon={r.icon} className="shrink-0" /> : null}
                      {shokuseiColorKey(r.color) ? <span className={`org-dot ${orgColorClass(shokuseiColorKey(r.color))}`} aria-hidden /> : null}
                      {r.href ? (
                        <Link href={r.href} className="gantt-name" title={r.label}>
                          {r.label}
                        </Link>
                      ) : (
                        <span className="gantt-name" title={r.label}>
                          {r.label}
                        </span>
                      )}
                      {r.sublabel ? <span className="gantt-sub">{r.sublabel}</span> : null}
                      {r.external ? <span className="gantt-external"><Badge tone="warning">{EXTERNAL_LABEL}</Badge></span> : null}
                    </div>
                    <div className="gantt-lane" style={{ width }}>
                      {range ? (
                        <div
                          className={`gantt-bar ${tone} ${r.editable ? "is-editable" : ""} ${dragging ? "is-dragging" : ""}`}
                          style={{ left, width: Math.max(w, 4) }}
                          title={`${r.label}　${md(range.start)} → ${md(range.end)}${r.derived ? "（タスクの範囲）" : ""}`}
                          aria-label={`${r.label} ${md(range.start)}から${md(range.end)}`}
                          onPointerDown={(e) => onPointerDown(e, r, "move")}
                          onPointerMove={(e) => onPointerMove(e, r)}
                          onPointerUp={() => void onPointerUp(r)}
                          onPointerCancel={() => setDrag(null)}
                        >
                          {r.editable ? (
                            <>
                              <div className="gantt-handle gantt-handle-start" onPointerDown={(e) => onPointerDown(e, r, "start")} />
                              <div className="gantt-handle gantt-handle-end" onPointerDown={(e) => onPointerDown(e, r, "end")} />
                            </>
                          ) : null}
                          {dragging ? <span className="gantt-bar-tip">{md(drag.start)} → {md(drag.end)}</span> : null}
                        </div>
                      ) : r.kind !== "group" ? (
                        <span className="gantt-undated">日付未設定</span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
