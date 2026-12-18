"use client";
/**
 * 受けたオーダーの状態を、受け手の職制で進める（権限は task.workReceived、サーバで再判定）。
 * 編集できない人には表示だけを出す。
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui";
import { TASK_STATUS, TASK_STATUSES } from "@/lib/status";
import type { TaskStatus } from "@/db/schema";
import { send } from "@/app/p/_components/send";

export function ReceivedStatus({ taskId, status, editable }: { taskId: number; status: TaskStatus; editable: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState<TaskStatus>(status);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!editable) return <Badge tone={TASK_STATUS[status].tone}>{TASK_STATUS[status].label}</Badge>;

  return (
    <span className="inline-flex items-center gap-2">
      <select
        className="select !py-1 !text-sm"
        aria-label="状態"
        value={value}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value as TaskStatus;
          const prev = value;
          setValue(next);
          setError(null);
          startTransition(async () => {
            const r = await send("PATCH", `/api/tasks/${taskId}`, { status: next });
            if (!r.ok) {
              setValue(prev);
              setError(r.error);
              return;
            }
            router.refresh();
          });
        }}
      >
        {/* 中止は依頼元が決める（受け手の選択肢には出さない。今が中止ならそのまま表示） */}
        {TASK_STATUSES.filter((s) => s !== "canceled" || status === "canceled").map((s) => (
          <option key={s} value={s}>
            {TASK_STATUS[s].label}
          </option>
        ))}
      </select>
      {error ? <span className="text-xs text-error">{error}</span> : null}
    </span>
  );
}
