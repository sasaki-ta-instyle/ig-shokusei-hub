"use client";
/**
 * 選んだらすぐ保存するプルダウン。
 * 値はサーバのデータ（props）が正。ただし保存して再取得が届くまでの間は、選んだ値をそのまま出しておく
 * （出さないと一瞬元の値に戻り、再取得で新しい値に跳ねて見える）。保存に失敗したら元の値に戻す。
 */
import { useState, type ComponentProps } from "react";
import type { SendResult } from "./send";

type Props = Omit<ComponentProps<"select">, "value" | "defaultValue" | "onChange"> & {
  value: string;
  /** 保存する。null を返したら（確認で取りやめた等）何も変えない */
  onSave: (next: string) => Promise<SendResult> | null;
};

export function SavedSelect({ value, onSave, ...rest }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  // サーバの値が変わったら（再取得が届いたら）下書きを捨ててサーバの値を出す
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    setDraft(null);
  }

  return (
    <select
      {...rest}
      value={draft ?? value}
      onChange={(e) => {
        const next = e.target.value;
        const pending = onSave(next);
        if (pending === null) return;
        setDraft(next);
        void pending.then((r) => {
          if (!r.ok) setDraft(null);
        });
      }}
    />
  );
}
