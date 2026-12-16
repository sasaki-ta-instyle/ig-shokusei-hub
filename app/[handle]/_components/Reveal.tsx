/**
 * 人のページで、報酬・評価・グレード・年齢など人に見られたくない項目を畳んでおく枠（既定は閉じる。オーナーには開いて出す）。見出しを押すと開く。
 * 画面共有や横から覗かれたときに、開かない限り数字が出ないようにするため。開閉はブラウザの <details> に任せる（JS 不要）。
 * ページ上の「すべて表示」（./RevealAll.tsx）は data-reveal の付いたものを一度に開く。
 * 畳むのは見た目だけで、見られない人にはそもそも DB から読まない（lib/talent/access）のは変わらない。
 */
import type { ReactNode } from "react";
import { CaretDown } from "@phosphor-icons/react/dist/ssr";

export function Reveal({
  title,
  note,
  className = "mb-12",
  defaultOpen = false,
  children,
}: {
  title: string;
  note?: string;
  className?: string;
  /** 最初から開いておく（オーナーが評価面談で見るとき）。 */
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={className} aria-label={title}>
      <details className="group" data-reveal open={defaultOpen}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 rounded-[var(--r)] bg-surface px-4 py-3 [&::-webkit-details-marker]:hidden">
          <h3>{title}</h3>
          {note ? <span className="text-xs text-muted">{note}</span> : null}
          <span className="ml-auto flex items-center gap-1 text-xs text-muted">
            <span className="group-open:hidden">押すと表示</span>
            <span className="hidden group-open:inline">押すと隠す</span>
            <CaretDown size={16} weight="bold" aria-hidden className="transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <div className="mt-4">{children}</div>
      </details>
    </section>
  );
}
