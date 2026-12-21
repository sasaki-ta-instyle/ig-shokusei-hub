"use client";
/**
 * 入退社の中の切り替え（今週やること・入社・退職者・社員・アカウント・貸与物、管理者は手順ひな形・担当者）。
 * 今のタブはパスから決める。
 */
import { usePathname } from "next/navigation";
import { Tabs, type TabItem } from "@/components/ui";

const BASE: TabItem[] = [
  { key: "home", label: "今週やること", href: "/onoff" },
  { key: "cases", label: "入社・退職者", href: "/onoff/cases" },
  { key: "people", label: "社員", href: "/onoff/people" },
  { key: "services", label: "アカウント", href: "/onoff/services" },
  { key: "assets", label: "貸与物", href: "/onoff/assets" },
];
const ADMIN: TabItem[] = [
  { key: "templates", label: "手順ひな形", href: "/onoff/admin/templates" },
  { key: "teams", label: "担当者", href: "/onoff/admin/teams" },
];

export function OnoffTabs({ admin }: { admin: boolean }) {
  const pathname = usePathname();
  const items = admin ? [...BASE, ...ADMIN] : BASE;
  const active =
    [...items].filter((t) => t.href !== "/onoff").find((t) => pathname === t.href || pathname.startsWith(`${t.href}/`))?.key ?? "home";
  return <Tabs items={items} active={active} ariaLabel="入退社" />;
}
