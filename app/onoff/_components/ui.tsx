/**
 * 入退社の画面で使う小さな部品（職制ハブの components/ui の上に載せる）。
 */
import type { ReactNode } from "react";
import type { HrAuditLog } from "@/db/schema";
import { Badge } from "@/components/ui";
import { checkStatus } from "@/lib/onoff/accounts";
import { fmtDate, fmtDateTimeJst } from "@/lib/onoff/dates";

/** 縦に並ぶフォーム（ActionForm に渡す className）。結果の文言は改行をそのまま出す。 */
export const STACK_FORM = "flex-col !items-stretch [&>button]:self-start [&_[role=status]]:whitespace-pre-wrap";

/** 畳める枠（details）。 */
export function Fold({ title, children, open, extra }: { title: ReactNode; children: ReactNode; open?: boolean; extra?: ReactNode }) {
  return (
    <details className="card" open={open}>
      <summary className="cursor-pointer font-medium">
        {title}
        {extra ? <span className="ml-2 text-xs font-normal text-muted">{extra}</span> : null}
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}

/** 見出し（件数つき）。 */
export function SectionTitle({ children, count, actions }: { children: ReactNode; count?: number; actions?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-4">
      <h4>
        {children}
        {count !== undefined ? <span className="ml-2 text-sm font-normal text-muted">{count}件</span> : null}
      </h4>
      {actions}
    </div>
  );
}

/** チェックボックス 1 つ（ラベルつき）。 */
export function Check({ name, label, defaultChecked, value, form }: { name: string; label: ReactNode; defaultChecked?: boolean; value?: string; form?: string }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} form={form} className="mt-1" />
      <span>{label}</span>
    </label>
  );
}

/** 変更履歴の一覧。 */
export function History({ logs, empty = "履歴はまだありません。" }: { logs: HrAuditLog[]; empty?: string }) {
  if (!logs.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {logs.map((l) => (
        <li key={l.id} className="grid grid-cols-[128px_120px_minmax(0,1fr)] gap-3 rounded-[var(--r-sm)] bg-[var(--color-bg)] px-3 py-1.5">
          <span className="tabular-nums text-muted">{fmtDateTimeJst(l.at)}</span>
          <span className="truncate font-medium">{l.actorName}</span>
          <span>{l.summary}</span>
        </li>
      ))}
    </ul>
  );
}

/** 棚卸しの状態の札。済み＝緑、一度もしていない・時間がたった＝要棚卸し（黄）。 */
export function CheckBadge({ s, today, withYear = false }: { s: { checkedAt: Date | null }; today: Date; withYear?: boolean }) {
  const { stale } = checkStatus(s, today);
  const date = s.checkedAt ? fmtDate(s.checkedAt, withYear).replace(/（.）$/, "") : null;
  return (
    <Badge tone={stale ? "warning" : "success"}>
      {stale ? "要棚卸し" : "棚卸し済み"}
      {date ? <span className="tabular-nums opacity-80">{date}</span> : null}
    </Badge>
  );
}

/** 数字の大きい表示（概算の月額など）。 */
export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "warn" }) {
  return (
    <div className={`card ${tone === "warn" ? "card-accent" : ""}`}>
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="mt-1 font-display text-2xl tabular-nums">{value}</div>
      {sub ? <div className="mt-1 text-xs text-muted">{sub}</div> : null}
    </div>
  );
}

/** 戻るリンクの行。 */
export function BackLink({ children }: { children: ReactNode }) {
  return <p className="mb-2 text-sm">{children}</p>;
}

/** 進み具合の棒（0〜100）。 */
export function Bar({ pct }: { pct: number }) {
  return (
    <div className="h-2 overflow-hidden rounded-[var(--r-pill)] bg-surface-3" aria-hidden>
      <div className="h-full rounded-[var(--r-pill)] bg-text" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}
