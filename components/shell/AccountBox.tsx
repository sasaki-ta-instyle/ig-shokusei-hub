"use client";
/**
 * サイドバー下の「今だれとして見ているか」。
 * - AUTH_MODE=open：表示する人を選ぶ（cookie igsh_viewas。lib/actions/view-as.ts）
 * - AUTH_MODE=password：名前とログアウト
 */
import { useTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { SignOut, UserSwitch } from "@phosphor-icons/react";
import { setViewAs } from "@/lib/actions/view-as";
import { withBasePath } from "@/lib/base-path";
import type { AuthMode } from "@/lib/auth-mode";

export function AccountBox({
  authMode,
  actor,
  members,
}: {
  authMode: AuthMode;
  actor: { id: number; name: string; roleLabel: string };
  members: { id: number; label: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (authMode === "open") {
    return (
      <div className="rounded-[var(--r)] bg-surface-2 p-3">
        <label htmlFor="view-as" className="field-label flex items-center gap-1">
          <UserSwitch size={16} />
          表示する人（試験公開）
        </label>
        <select
          id="view-as"
          className="select"
          value={actor.id}
          disabled={pending}
          onChange={(e) => {
            const id = Number(e.target.value);
            startTransition(async () => {
              const r = await setViewAs(id);
              if (!r.ok) setError(r.error);
              else {
                setError(null);
                router.refresh();
              }
            });
          }}
        >
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        {error ? <div className="field-error">{error}</div> : null}
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 rounded-[var(--r)] bg-surface-2 p-3">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{actor.name}</div>
        <div className="text-xs text-muted">{actor.roleLabel}</div>
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        aria-label="ログアウト"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await fetch(withBasePath("/api/auth/logout"), { method: "POST" });
            router.push("/login");
            router.refresh();
          })
        }
      >
        <SignOut size={16} />
      </button>
    </div>
  );
}
