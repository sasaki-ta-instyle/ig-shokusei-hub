"use client";
/**
 * Server Action を呼ぶフォーム。結果（ok / error）をボタンの横に出す。
 * 送信後にフォームを空に戻さない（エラー時に入力が消えないように）。
 * 表の 1 行を 1 フォームにしたいときは id を渡し、行の入力欄に form={id} を付ける。
 *
 *   <ActionForm id="company-3" action={saveCompany} submitLabel="保存">
 *     <input type="hidden" name="id" value={3} />
 *   </ActionForm>
 */
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";

export type ActionFormResult = { ok: true; message: string } | { ok: false; error: string } | null;

export function ActionForm({
  action,
  id,
  children,
  submitLabel = "保存",
  submitVariant = "primary",
  confirmMessage,
  className,
  disabled,
  onSuccess,
}: {
  action: (prev: ActionFormResult, fd: FormData) => Promise<ActionFormResult>;
  id?: string;
  children?: ReactNode;
  submitLabel?: string;
  submitVariant?: "primary" | "secondary" | "danger" | "accent";
  /** 送信前に確認する文（削除など）。 */
  confirmMessage?: string;
  className?: string;
  disabled?: boolean;
  /** 保存が通ったあとに呼ぶ（行の編集を閉じるなど）。 */
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const onSuccessRef = useRef(onSuccess);
  useEffect(() => {
    onSuccessRef.current = onSuccess;
  });
  useEffect(() => {
    if (state?.ok) onSuccessRef.current?.();
  }, [state]);
  return (
    <form
      id={id}
      className={["flex items-center gap-3", className ?? ""].join(" ")}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirmMessage && !window.confirm(confirmMessage)) return;
        const fd = new FormData(e.currentTarget);
        startTransition(() => formAction(fd));
      }}
    >
      {children}
      <button type="submit" className={`btn btn-sm btn-${submitVariant}`} disabled={pending || disabled}>
        {pending ? "保存中…" : submitLabel}
      </button>
      {state ? (
        <span role="status" className={`text-xs ${state.ok ? "text-[var(--color-badge-success-fg)]" : "text-error"}`}>
          {state.ok ? state.message : state.error}
        </span>
      ) : null}
    </form>
  );
}
