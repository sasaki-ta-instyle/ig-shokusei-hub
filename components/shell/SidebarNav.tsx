"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowsCounterClockwise,
  BookOpenText,
  Buildings,
  CalendarBlank,
  ChartBarHorizontal,
  Database,
  DoorOpen,
  GearSix,
  House,
  Notebook,
  NotePencil,
  Target,
  TreeStructure,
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
  org: TreeStructure,
  r360: ArrowsCounterClockwise,
  goals: Target,
  onoff: DoorOpen,
  db: Database,
  company: Buildings,
  admin: GearSix,
  manual: BookOpenText,
} satisfies Record<string, Icon>;

/** external：アプリの外（マニュアルなど）。basePath を付けず別タブで開く。 */
export type NavItem = { href: string; label: string; icon: keyof typeof ICONS; external?: boolean };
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
              if (item.external) {
                return (
                  <a key={item.href} href={item.href} className="nav-link" target="_blank" rel="noopener noreferrer">
                    <IconCmp size={20} />
                    <span>{item.label}</span>
                  </a>
                );
              }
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
