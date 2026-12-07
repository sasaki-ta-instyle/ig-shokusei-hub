import type { ReactNode, SelectHTMLAttributes } from "react";
import { Field } from "./Input";

export type SelectOption = { value: string | number; label: string; disabled?: boolean };

export type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> & {
  options: readonly SelectOption[];
  /** 先頭に置く「未選択」の行（value=""）。 */
  placeholder?: string;
  label?: ReactNode;
  error?: string | null;
};

/** 選択肢は options で渡す（自由入力にしない）。 */
export function Select({ options, placeholder, label, error, className, id, name, ...rest }: SelectProps) {
  const el = (
    <select id={id ?? (label ? name : undefined)} name={name} className={["select", className ?? ""].join(" ")} {...rest}>
      {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
      {options.map((o) => (
        <option key={String(o.value)} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
  if (!label && !error) return el;
  return (
    <Field label={label} error={error} htmlFor={id ?? name}>
      {el}
    </Field>
  );
}
