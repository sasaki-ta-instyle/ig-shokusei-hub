"use client";
/** 絞り込み（選んだら URL のクエリを書き換える。状態は URL が持つので再読込・共有で同じ絞り込みになる）。 */
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useTransition } from "react";

export type FilterField = { name: string; label: string; options: { value: string; label: string }[]; placeholder?: string };

export function Filters({ fields }: { fields: FilterField[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();
  return (
    <div className="hub-filters form-row" aria-busy={pending}>
      {fields.map((f) => (
        <label key={f.name}>
          <span className="field-label">{f.label}</span>
          <select
            className="select"
            value={sp.get(f.name) ?? ""}
            onChange={(e) => {
              const q = new URLSearchParams(sp.toString());
              if (e.target.value) q.set(f.name, e.target.value);
              else q.delete(f.name);
              startTransition(() => router.replace(`${pathname}?${q.toString()}`, { scroll: false }));
            }}
          >
            {f.placeholder !== undefined ? <option value="">{f.placeholder}</option> : null}
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {pending ? <span role="status" className="text-xs text-muted">読み込み中…</span> : null}
    </div>
  );
}
