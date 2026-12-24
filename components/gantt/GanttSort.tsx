"use client";
/**
 * ガントのプロジェクトの並び。押すとその並びにし、もう一度で逆順（「既定」は逆にしない）。
 * 並びは人ごとに覚える（setUserSort）。全体ガントは職制ごとのまとまりの中で並べる。
 * 選択肢は既定で職制のプロジェクトのもの（GANTT_SORT_OPTIONS）。会社DB は options で自分の選択肢を渡す。
 * 「既定」の column は sortOrder（作った順・スプレッドシートの順）で、逆にしない。
 */
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { CaretDown, CaretUp } from "@phosphor-icons/react";
import type { SortSpec } from "@/lib/table-sort";
import type { SortAction } from "@/components/ui/SortTh";
import { GANTT_SORT_OPTIONS } from "@/app/p/_lib/gantt-sort";


export function GanttSort({
  action,
  table,
  sort,
  options = GANTT_SORT_OPTIONS,
}: {
  action: SortAction;
  table: string;
  sort: SortSpec;
  options?: readonly { column: string; label: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const known = options.some((o) => o.column === sort.column);
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="プロジェクトの並び">
      <span className="text-sm text-muted">並び</span>
      <div className="tabs">
      {options.map((o) => {
        const active = known ? sort.column === o.column : o.column === "sortOrder";
        const Icon = sort.dir === "asc" ? CaretUp : CaretDown;
        return (
          <button
            key={o.column}
            type="button"
            className="tab inline-flex items-center gap-1"
            aria-pressed={active}
            disabled={pending}
            title={o.column === "sortOrder" ? "作った順" : "押すと並べ替え（もう一度で逆順）"}
            onClick={() =>
              startTransition(async () => {
                await action({ table, column: o.column, periodId: null });
                router.refresh();
              })
            }
          >
            {o.label}
            {active && o.column !== "sortOrder" ? <Icon size={12} weight="bold" /> : null}
          </button>
        );
      })}
      </div>
    </div>
  );
}
