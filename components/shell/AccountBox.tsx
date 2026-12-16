"use client";
/**
 * サイドバー下の「今だれとして見ているか」。
 * - AUTH_MODE=open：表示する人を選ぶ（cookie igsh_viewas。lib/actions/view-as.ts）
 * - AUTH_MODE=password / google：名前とログアウト
 * 管理者には、その上に「見え方」の切り替え（職制長・上長・メンバー・管理者。lib/actions/view-mode.ts）を出す。
 */
import { useTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { SignOut, UserSwitch } from "@phosphor-icons/react";
import { setViewAs } from "@/lib/actions/view-as";
import { setViewMode } from "@/lib/actions/view-mode";
import { VIEW_MODES, type ViewMode } from "@/lib/view-mode";
import { ADMIN_LABEL, OWNER_LABEL, ROLE_LABEL } from "@/lib/master-labels";
import type { MemberRole } from "@/db/schema";
import { withBasePath } from "@/lib/base-path";
import type { AuthMode } from "@/lib/auth-mode";

export function AccountBox(props: {
  authMode: AuthMode;
  actor: { id: number; name: string; roleLabel: string };
  members: { id: number; label: string }[];
  /** 管理者だけ。今の見え方と、実務の役割。 */
  viewSwitch: { current: ViewMode; baseRole: MemberRole } | null;
}) {
  return (
    <div className="flex flex-col gap-2">
      {props.viewSwitch ? <ViewModeSwitch {...props.viewSwitch} /> : null}
      <Account {...props} />
    </div>
  );
}

function ViewModeSwitch({ current, baseRole }: { current: ViewMode; baseRole: MemberRole }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const choose = (next: ViewMode) => {
    if (next === current) return;
    startTransition(async () => {
      const r = await setViewMode(next);
      if (!r.ok) setError(r.error);
      else {
        setError(null);
        router.refresh();
      }
    });
  };
  return (
    <div>
      <div className="field-label">見え方</div>
      {/* サイドバーの幅に横並びだと文字が縦に折れるので 2 列に並べる */}
      <div className="tabs w-full" style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }} role="group" aria-label="見え方">
        {VIEW_MODES.map((m) => (
          <button key={m} type="button" className="tab whitespace-nowrap" style={{ padding: "6px 8px" }} aria-pressed={current === m} disabled={pending} onClick={() => choose(m)}>
            {m === "admin" ? ADMIN_LABEL : m === "owner" ? OWNER_LABEL : ROLE_LABEL[m]}
          </button>
        ))}
      </div>
      {current === "owner" ? (
        <div className="mt-1 text-xs text-muted">オーナーの見え方で表示中（職制・部下なし）</div>
      ) : current !== "admin" && current !== baseRole ? (
        <div className="mt-1 text-xs text-muted">{ROLE_LABEL[current]}の見え方で表示中（職制・部下はご自身のまま）</div>
      ) : null}
      {error ? <div className="field-error">{error}</div> : null}
    </div>
  );
}

function Account({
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
