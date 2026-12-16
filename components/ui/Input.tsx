import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { DATE_INPUT_MAX } from "@/lib/dates";

type FieldProps = { label?: ReactNode; error?: string | null; hint?: ReactNode };

/** ラベル・エラーを付けるときの外枠。 */
export function Field({ label, error, hint, htmlFor, children }: FieldProps & { htmlFor?: string; children: ReactNode }) {
  return (
    <div>
      {label ? (
        <label className="field-label" htmlFor={htmlFor}>
          {label}
        </label>
      ) : null}
      {children}
      {hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}
      {error ? <div className="field-error">{error}</div> : null}
    </div>
  );
}

export type InputProps = InputHTMLAttributes<HTMLInputElement> & FieldProps;

/** テキスト・数値・日付などの入力欄。label を渡すと Field で包む。日付は年が 6 桁にならないよう max を既定で付ける（DATE_INPUT_MAX）。 */
export function Input({ label, error, hint, className, id, name, ...rest }: InputProps) {
  const max = rest.max ?? (rest.type === "date" ? DATE_INPUT_MAX : undefined);
  const input = <input id={id ?? (label ? name : undefined)} name={name} className={["input", className ?? ""].join(" ")} {...rest} max={max} />;
  if (!label && !error && !hint) return input;
  return (
    <Field label={label} error={error} hint={hint} htmlFor={id ?? name}>
      {input}
    </Field>
  );
}

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & FieldProps;

export function Textarea({ label, error, hint, className, id, name, rows = 3, ...rest }: TextareaProps) {
  const el = <textarea id={id ?? (label ? name : undefined)} name={name} rows={rows} className={["input", className ?? ""].join(" ")} {...rest} />;
  if (!label && !error && !hint) return el;
  return (
    <Field label={label} error={error} hint={hint} htmlFor={id ?? name}>
      {el}
    </Field>
  );
}
