"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowsCounterClockwise,
  CalendarBlank,
  ChartBarHorizontal,
  Database,
  GearSix,
  House,
  Notebook,
  NotePencil,
  UsersThree,
  Wallet,
  type Icon,
} from "@phosphor-icons/react";

const ICONS = {
  home: House,
  gantt: ChartBarHorizontal,
  calendar: CalendarBlank,
  log: NotePencil,
  ledger: Notebook,
  pl: Wallet,
  people: UsersThree,
  r360: ArrowsCounterClockwise,
  db: Database,
  admin: GearSix,
} satisfies Record<string, Icon>;

export type NavItem = { href: string; label: string; icon: keyof typeof ICONS };
export type NavSection = { label?: string; items: NavItem[] };

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav({ sections }: { sections: NavSection[] }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-6">
      {sections
        .filter((s) => s.items.length > 0)
        .map((s, i) => (
          <div key={s.label ?? i} className="flex flex-col gap-1">
            {s.label ? <div className="eyebrow nav-section-label">{s.label}</div> : null}
            {s.items.map((item) => {
              const IconCmp = ICONS[item.icon];
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="nav-link"
                  aria-current={isActive(pathname, item.href) ? "page" : undefined}
                >
                  <IconCmp size={20} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
    </nav>
  );
}
