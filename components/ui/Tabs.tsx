import Link from "next/link";

export type TabItem = { key: string; label: string; href: string };

/**
 * リンクで切り替えるタブ（?tab=xxx など URL に状態を持つ。再読込・共有で同じタブが開く）。
 * active は今のタブの key。
 */
export function Tabs({ items, active, ariaLabel }: { items: readonly TabItem[]; active: string; ariaLabel?: string }) {
  return (
    <nav className="tabs" role="tablist" aria-label={ariaLabel}>
      {items.map((t) => (
        <Link key={t.key} href={t.href} role="tab" aria-selected={t.key === active} className="tab" scroll={false}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
