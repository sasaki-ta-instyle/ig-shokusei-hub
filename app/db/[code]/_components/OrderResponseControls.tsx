"use client";
/**
 * 受けたオーダーの返事（返事待ち・受けた・相談中）と、受け手の職制長・上長の「受ける」「相談する」（task.respondOrder。サーバで再判定）。
 * 返事ができない人には表示だけを出す。相談するはひとこと（必須）を書いて送る。
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui";
import { send } from "@/app/p/_components/send";
import { orderResponseLabel, orderResponseTone, type OrderResponse } from "@/lib/order-response";

export function OrderResponseControls({
  taskId,
  title,
  response,
  returnNote,
  canRespond,
}: {
  taskId: number;
  title: string;
  response: Exclude<OrderResponse, "none">;
  returnNote: string | null;
  canRespond: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();

  const respond = (body: Record<string, unknown>) =>
    startTransition(async () => {
      setError(null);
      const r = await send("POST", `/api/tasks/${taskId}/respond`, body);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setWriting(false);
      setNote("");
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-1 text-xs">
      <span className="flex flex-wrap items-center gap-1">
        <Badge tone={orderResponseTone(response)}>{orderResponseLabel(response)}</Badge>
        {canRespond && (response === "pending" || response === "returned") ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={pending}
            onClick={() => {
              if (window.confirm(`「${title}」を受けます（この職制の仕事になります）`)) respond({ response: "receive" });
            }}
          >
            受ける
          </button>
        ) : null}
        {canRespond && response === "pending" && !writing ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => setWriting(true)}>
            相談する
          </button>
        ) : null}
      </span>
      {response === "returned" && returnNote ? <span className="text-muted">相談：{returnNote}</span> : null}
      {writing ? (
        <form
          className="flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            respond({ response: "return", note });
          }}
        >
          <textarea
            className="input"
            rows={2}
            required
            maxLength={1000}
            aria-label="相談したいこと"
            placeholder="聞きたいこと・変えてほしいこと"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <span className="flex gap-1">
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !note.trim()}>
              相談を送る
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWriting(false)}>
              やめる
            </button>
          </span>
        </form>
      ) : null}
      {error ? <span className="text-error">{error}</span> : null}
    </div>
  );
}
