"use client";
/**
 * 並べ替えできる見出し。押すとその列で昇順 → もう一度で降順。並べ方と保存は action（Server Action）が決める。
 *   管理画面：setAdminSort（全員で共有）／職制 DB：setUserSort（人ごと）
 * readOnly の人には今の並びの矢印だけを出す。
 */
import { useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CaretDown, CaretUp, CaretUpDown } from "@phosphor-icons/react";
import type { SortSpec } from "@/lib/table-sort";

export type SortAction = (input: { table: string; column: string; periodId: number | null }) => Promise<unknown>;

export function SortTh({
  action,
  table,
  column,
  sort,
  periodId,
  readOnly = false,
  num,
  children,
}: {
  action: SortAction;
  table: string;
  column: string;
  sort: SortSpec;
  periodId?: number | null;
  readOnly?: boolean;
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
              await action({ table, column, periodId: periodId ?? null });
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
