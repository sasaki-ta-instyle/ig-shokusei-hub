"use client";
/**
 * 並べ替えできる見出し。押すとその列で昇順 → もう一度で降順。並びは保存され全員で共有（setAdminSort）。
 * 閲覧のみ（readOnly）の人には今の並びの矢印だけを出す。
 */
import { useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CaretDown, CaretUp, CaretUpDown } from "@phosphor-icons/react";
import type { SortSpec } from "@/lib/table-sort";
import { setAdminSort } from "../actions";

export function SortTh({
  table,
  column,
  sort,
  periodId,
  readOnly,
  num,
  children,
}: {
  table: string;
  column: string;
  sort: SortSpec;
  periodId?: number | null;
  readOnly: boolean;
  num?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const active = sort.column === column;
  const Icon = !active ? CaretUpDown : sort.dir === "asc" ? CaretUp : CaretDown;
  const ariaSort = active ? (sort.dir === "asc" ? "ascending" : "descending") : "none";

  return (
    <th className={num ? "num" : undefined} aria-sort={ariaSort}>
      {readOnly ? (
        <span className={`sort-th ${active ? "is-active" : ""}`}>
          {children}
          {active ? <Icon size={12} weight="bold" /> : null}
        </span>
      ) : (
        <button
          type="button"
          className={`sort-th ${active ? "is-active" : ""}`}
          disabled={pending}
          title="押すと並べ替え（もう一度で逆順）"
          onClick={() =>
            startTransition(async () => {
              await setAdminSort({ table, column, periodId: periodId ?? null });
              router.refresh();
            })
          }
        >
          {children}
          <Icon size={12} weight="bold" />
        </button>
      )}
    </th>
  );
}
