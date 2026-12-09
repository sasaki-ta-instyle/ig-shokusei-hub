"use client";
/**
 * タレントの CSV 取り込み（貼り付けかファイル）。1 行でも誤りがあれば何も入らず、行番号つきの誤りを並べる。
 */
import { startTransition, useActionState, useState } from "react";
import { Select, Textarea } from "@/components/ui";
import { CSV_HEADERS, CSV_KIND_LABEL, CSV_KINDS, type CsvKind } from "@/lib/talent/csv-import";
import { GRANULARITY_LABEL } from "@/lib/talent/metrics";
import type { TalentGranularity } from "@/db/schema";
import { importTalentCsv } from "../talent-actions";

export function TalentCsvImport({ metricKeys }: { metricKeys: { key: string; label: string; granularity: TalentGranularity }[] }) {
  const [kind, setKind] = useState<CsvKind>("metrics");
  const [state, action, pending] = useActionState(importTalentCsv, null);
  return (
    <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-6">
      <form
        className="card flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => action(fd));
        }}
      >
        <Select
          label="種類"
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as CsvKind)}
          options={CSV_KINDS.map((k) => ({ value: k, label: CSV_KIND_LABEL[k] }))}
        />
        <Textarea
          label="CSV を貼り付ける"
          name="text"
          rows={8}
          className="font-mono text-xs"
          placeholder={CSV_HEADERS[kind].join(",")}
          hint="ファイルを選んだときはファイルの方を読みます。1 行目は見出し（右の形のまま）。"
        />
        <label className="flex flex-col gap-1 text-sm">
          <span className="field-label">または CSV ファイル（UTF-8）</span>
          <input type="file" name="file" accept=".csv,text/csv" />
        </label>
        <div className="flex items-center gap-3">
          <button type="submit" className="btn btn-sm btn-primary" disabled={pending}>
            {pending ? "取り込み中…" : "取り込む"}
          </button>
          {state?.ok ? <span role="status" className="text-xs text-[var(--color-badge-success-fg)]">{state.message}</span> : null}
        </div>
        {state && !state.ok ? (
          <div role="alert" className="rounded-[var(--r)] bg-surface-2 p-3 text-sm">
            <div className="mb-2 font-semibold text-error">取り込めませんでした（何も書き込んでいません）</div>
            <ul className="flex flex-col gap-1">
              {state.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </form>

      <div className="flex flex-col gap-3 text-sm">
        <div>
          <div className="field-label">見出し</div>
          <code className="block rounded-[var(--r-sm)] bg-surface-2 p-2 text-xs">{CSV_HEADERS[kind].join(",")}</code>
        </div>
        {kind === "metrics" ? (
          <>
            <p className="text-muted">period は月ごとの指標なら 2026-11、半期ごとなら 2026H1（4〜9 月）/ 2026H2（10〜翌 3 月）。同じ人・指標・期間は上書きします。</p>
            <ul className="flex flex-col gap-1">
              {metricKeys.map((m) => (
                <li key={m.key} className="flex justify-between gap-2">
                  <code className="text-xs">{m.key}</code>
                  <span className="text-muted">{m.label}（{GRANULARITY_LABEL[m.granularity]}）</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-muted">空のセルは「そこは触らない」。グレードと grade_effective_on、月収・年収と salary_effective_on は揃えて入れます。last_bonus（前回ボーナス）は報酬と同じ行に入れ、もらっていない人は空にします（画面は「-」）。日付は 2026-04-01 の形、金額は円の整数。同じ人・同じ適用日は上書きします。</p>
        )}
      </div>
    </div>
  );
}
