"use client";
/**
 * メンバー台帳の CSV 取り込み（貼り付けかファイル）。「確かめる」で行ごとに変わる項目を見せ、「取り込む」で書く。
 * 1 行でも誤りがあれば何も入らず、行番号つきの誤りを並べる。雛形は今の台帳の書き出し（/admin/members/csv）。
 */
import { startTransition, useActionState, useRef } from "react";
import { DownloadSimple } from "@phosphor-icons/react";
import { Badge, Textarea } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { MEMBER_CSV_HEADER, MEMBER_CSV_HELP } from "@/lib/members/csv-import";
import { importMemberCsv } from "../member-csv-actions";

export function MemberCsvImport() {
  const [state, action, pending] = useActionState(importMemberCsv, null);
  const formRef = useRef<HTMLFormElement>(null);
  const submit = (mode: "preview" | "apply") => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    fd.set("mode", mode);
    startTransition(() => action(fd));
  };
  const previewed = state?.ok === true && !state.applied;

  return (
    <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-6">
      <form ref={formRef} className="card flex flex-col gap-4" onSubmit={(e) => e.preventDefault()}>
        <a href={withBasePath("/admin/members/csv")} className="btn btn-secondary btn-sm self-start" download>
          <DownloadSimple size={16} /> 今の台帳を CSV で書き出す（雛形）
        </a>
        <Textarea
          label="CSV を貼り付ける"
          name="text"
          rows={8}
          className="font-mono text-xs"
          placeholder={MEMBER_CSV_HEADER.join(",")}
          hint="ファイルを選んだときはファイルの方を読みます。1 行目は見出し（右の形のまま）。"
        />
        <label className="flex flex-col gap-1 text-sm">
          <span className="field-label">または CSV ファイル（UTF-8）</span>
          <input type="file" name="file" accept=".csv,text/csv" />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-sm btn-secondary" disabled={pending} onClick={() => submit("preview")}>
            {pending ? "確かめています…" : "確かめる"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={pending || !previewed}
            title={previewed ? undefined : "先に「確かめる」を押してください"}
            onClick={() => {
              if (window.confirm("この内容で台帳に取り込みますか？")) submit("apply");
            }}
          >
            取り込む
          </button>
          {state?.ok ? (
            <span role="status" className={`text-xs ${state.applied ? "text-[var(--color-badge-success-fg)]" : "text-muted"}`}>
              {state.message}
            </span>
          ) : null}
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
        {state?.ok ? (
          <ul className="flex flex-col gap-1 rounded-[var(--r)] bg-surface-2 p-3 text-sm">
            {state.rows.map((r) => (
              <li key={r.line} className="flex flex-wrap items-center gap-2">
                <span className="num w-14 text-xs text-muted">{r.line} 行目</span>
                <span className="font-semibold">{r.name}</span>
                {r.isNew ? (
                  <Badge tone="info">新しい人</Badge>
                ) : r.changes.length > 0 ? (
                  <span className="text-xs">{r.changes.join("・")}</span>
                ) : (
                  <span className="text-xs text-muted">変更なし</span>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </form>

      <div className="flex flex-col gap-3 text-sm">
        <div>
          <div className="field-label">見出し</div>
          <code className="block break-all rounded-[var(--r-sm)] bg-surface-2 p-2 text-xs">{MEMBER_CSV_HEADER.join(",")}</code>
        </div>
        <ul className="flex flex-col gap-1">
          {MEMBER_CSV_HEADER.map((h) => (
            <li key={h} className="flex justify-between gap-3">
              <code className="shrink-0 text-xs">{h}</code>
              <span className="text-right text-muted">{MEMBER_CSV_HELP[h]}</span>
            </li>
          ))}
        </ul>
        <p className="text-muted">
          行と人は、メールが同じ人 → メールが空で名前が同じ人（メールを足す）→ どちらも無ければ新しい人、の順で合わせます。空のセルは「そこは触らない」。
          新しい人は名前・メール・役割・主な職制が必須で、ログインは Google（パスワードは使いません）。
        </p>
      </div>
    </div>
  );
}
