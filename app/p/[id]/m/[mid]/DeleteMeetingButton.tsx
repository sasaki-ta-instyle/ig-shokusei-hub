"use client";
/** 議事録を消す（確認つき）。消したらプロジェクトのページに戻る。 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash } from "@phosphor-icons/react";
import { send } from "@/app/p/_components/send";

export function DeleteMeetingButton({ meetingId, projectId, title }: { meetingId: number; projectId: number; title: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`議事録「${title}」を消しますか？（元に戻せません。この議事録から作ったタスクは残ります）`)) return;
          startTransition(async () => {
            const r = await send("DELETE", `/api/meetings/${meetingId}`);
            if (!r.ok) setError(r.error);
            else {
              router.push(`/p/${projectId}`);
              router.refresh();
            }
          });
        }}
      >
        <Trash size={16} />
        議事録を消す
      </button>
      {error ? <span className="text-xs text-error">{error}</span> : null}
    </span>
  );
}
