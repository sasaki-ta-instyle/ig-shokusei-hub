"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setViewAs } from "@/lib/actions/view-as";

export function ViewAsPicker({
  members,
  currentId,
  next,
}: {
  members: { id: number; name: string; roleLabel: string }[];
  currentId: number | null;
  next: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div>
      <div className="grid grid-cols-3 gap-3">
        {members.map((m) => (
          <button
            key={m.id}
            type="button"
            disabled={pending}
            aria-pressed={m.id === currentId}
            className={`card text-left transition-colors hover:bg-surface-2 ${m.id === currentId ? "card-dark" : ""}`}
            onClick={() =>
              startTransition(async () => {
                const r = await setViewAs(m.id);
                if (!r.ok) return setError(r.error);
                router.push(next);
                router.refresh();
              })
            }
          >
            <div className="font-medium">{m.name}</div>
            <div className={`text-xs ${m.id === currentId ? "" : "text-muted"}`}>{m.roleLabel}</div>
          </button>
        ))}
      </div>
      {error ? <div className="notice notice-error mt-4">{error}</div> : null}
    </div>
  );
}
