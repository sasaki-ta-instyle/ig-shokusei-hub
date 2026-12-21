"use client";
/** サービス固有の項目を、行の追加・削除で編集する。結果は hidden の JSON（name="fields"）で送る。 */
import { useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { Button } from "@/components/ui";
import type { FieldDef } from "@/lib/onoff/accounts";

const TYPES = [
  { value: "text", label: "自由入力" },
  { value: "select", label: "1つ選ぶ" },
  { value: "multi", label: "複数選ぶ" },
] as const;

type Row = FieldDef & { optionsText: string };

export function FieldsEditor({ initial }: { initial: FieldDef[] }) {
  const [rows, setRows] = useState<Row[]>(initial.map((f) => ({ ...f, optionsText: (f.options ?? []).join(", ") })));
  const update = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const json = JSON.stringify(
    rows.map(({ optionsText, ...f }) => ({
      ...f,
      options: f.type === "text" ? undefined : optionsText.split(/[,、\n]/).map((s) => s.trim()).filter(Boolean),
    })),
  );

  return (
    <div className="flex flex-col gap-2">
      <input type="hidden" name="fields" value={json} />
      {rows.length === 0 ? <p className="text-xs text-muted">項目はまだありません（名前・ID・状態・開始日・終了日・メモは最初からあります）。</p> : null}
      {rows.map((f, i) => (
        <div key={i} className="grid grid-cols-[1fr_140px_1fr_auto] items-center gap-2">
          <input className="input" aria-label="項目名" placeholder="項目名（例: 権限）" value={f.label} onChange={(e) => update(i, { label: e.target.value })} />
          <select className="select" aria-label="入力のしかた" value={f.type} onChange={(e) => update(i, { type: e.target.value as FieldDef["type"] })}>
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <input
            className="input"
            aria-label="選択肢"
            placeholder={f.type === "text" ? "—" : "選択肢をカンマ区切りで"}
            disabled={f.type === "text"}
            value={f.type === "text" ? "" : f.optionsText}
            onChange={(e) => update(i, { optionsText: e.target.value })}
          />
          <Button size="sm" variant="ghost" onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>
            削除
          </Button>
        </div>
      ))}
      <div>
        <Button size="sm" icon={<Plus size={16} />} onClick={() => setRows((r) => [...r, { key: "", label: "", type: "text", optionsText: "" }])}>
          項目を追加
        </Button>
      </div>
    </div>
  );
}
