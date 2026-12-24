"use client";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * ツールチップ。マウスを乗せたとき・キーボードでフォーカスしたときに content を出す（改行はそのまま）。Esc で閉じる。
 * 中身は常に DOM にあり（閉じているときは hidden）、きっかけの要素の aria-describedby で読み上げにもつながる。
 * 画面の端ではみ出さないよう、下に入らなければ上に出し、左右は画面の中に寄せる。
 *
 *   <Tooltip content={note}>{(describedBy) => <span tabIndex={0} {...describedBy}>名前</span>}</Tooltip>
 *
 * children に渡す要素はフォーカスできるもの（リンク・ボタン、または tabIndex={0}）にする。
 */
export function Tooltip({
  content,
  children,
}: {
  content: string;
  children: (describedBy: { "aria-describedby": string }) => ReactNode;
}) {
  const id = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const place = useCallback(() => {
    const a = anchorRef.current?.getBoundingClientRect();
    const t = tipRef.current;
    if (!a || !t) return;
    const margin = 8;
    const w = t.offsetWidth;
    const h = t.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = a.bottom + margin;
    if (top + h > vh - margin) top = a.top - margin - h; // 下に入らなければ上
    top = Math.max(margin, Math.min(top, vh - margin - h));
    const left = Math.max(margin, Math.min(a.left, vw - margin - w));
    setPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onMove = () => place();
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [open, place]);

  return (
    <span
      ref={anchorRef}
      className="inline-flex min-w-0"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children({ "aria-describedby": id })}
      <span
        ref={tipRef}
        id={id}
        role="tooltip"
        className="tooltip"
        hidden={!open}
        style={pos && open ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: open ? "hidden" : undefined }}
      >
        {content}
      </span>
    </span>
  );
}
