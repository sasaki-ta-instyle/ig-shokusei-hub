"use client";
/** インライン編集の保存（送信 → 成功ならページを再取得）。最後の結果を 1 つだけ持つ。 */
import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { send, type SendResult } from "./send";

export type SaverStatus = { ok: boolean; text: string } | null;

export function useSaver() {
  const router = useRouter();
  const [status, setStatus] = useState<SaverStatus>(null);
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  const run = useCallback(
    async (method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown, okText = "保存しました"): Promise<SendResult> => {
      setBusy(true);
      setStatus({ ok: true, text: "保存中…" });
      const r = await send(method, path, body);
      setBusy(false);
      setStatus(r.ok ? { ok: true, text: okText } : { ok: false, text: r.error });
      if (r.ok) startTransition(() => router.refresh());
      return r;
    },
    [router],
  );
  return { status, busy, run, setStatus };
}

export function SaverMessage({ status }: { status: SaverStatus }) {
  if (!status) return null;
  return (
    <span role="status" className={`text-xs ${status.ok ? "text-muted" : "text-error"}`}>
      {status.text}
    </span>
  );
}
