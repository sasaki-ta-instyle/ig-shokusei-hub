"use client";
/**
 * 変えたら保存する日付欄（プロジェクトの期間・測る時期、タスクの開始・締め切り）。
 *
 * Chrome のカレンダーは、月を送る矢印を押しただけで欄の値が変わる（change が出る）。
 * 変わるたびにすぐ保存して欄を作り直すと、開いていたカレンダーが閉じてしまう。そこで
 * - 欄は作り直さず、打っている間・選んでいる間の値を手元に持って見せ続ける
 * - 保存は値が止まって少し経ってから（DEBOUNCE_MS）か、欄から離れたときにまとめて 1 回
 * - 保存は前の保存が終わってから順に送る（あとから選んだ値が必ず最後に残る）
 * 保存に失敗したら、手元の値を捨てて保存済みの値に戻す。
 */
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { DATE_INPUT_MAX } from "@/lib/dates";

const DEBOUNCE_MS = 800;

type Props = Omit<ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange" | "onBlur"> & {
  value: string | null;
  /** 戻りが { ok: false } なら失敗として元に戻す。 */
  onSave: (next: string | null) => Promise<unknown>;
};

const failed = (r: unknown) => typeof r === "object" && r !== null && "ok" in r && (r as { ok: unknown }).ok === false;

export function SavedDateInput({ value, onSave, max = DATE_INPUT_MAX, ...rest }: Props) {
  const saved = value ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [prevSaved, setPrevSaved] = useState(saved);
  // 保存済みの値が手元の値に追いついたら、手元の値を捨てる（ほかの人が変えた値もここで入る）
  if (prevSaved !== saved) {
    setPrevSaved(saved);
    if (draft === saved) setDraft(null);
  }

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<string | null>(null);
  const lastSent = useRef(saved);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  });
  useEffect(() => {
    lastSent.current = saved;
  }, [saved]);

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (next === null || next === lastSent.current) return;
    lastSent.current = next;
    queue.current = queue.current.then(() =>
      onSaveRef.current(next === "" ? null : next).then(
        (r) => {
          if (failed(r)) setDraft(null);
        },
        () => setDraft(null),
      ),
    );
  };

  // 画面を離れるときに、まだ送っていない値があれば送る
  useEffect(() => () => flush(), []);

  return (
    <input
      {...rest}
      type="date"
      max={max}
      value={draft ?? saved}
      onChange={(e) => {
        setDraft(e.target.value);
        pending.current = e.target.value;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(flush, DEBOUNCE_MS);
      }}
      onBlur={flush}
    />
  );
}
