/**
 * 一目の集計のセル（社員一覧・人ごとの表）。職制ハブのひも付け・進行中の手続き。
 */
import Link from "next/link";
import { Badge } from "@/components/ui";
import { fmtDate } from "@/lib/onoff/dates";
import type { GlanceCase, GlanceMember } from "@/lib/onoff/glance";

export function HubCell({ m }: { m: GlanceMember | null }) {
  if (!m) return <span className="text-xs text-muted">未登録</span>;
  if (m.archived) return <Badge tone="muted">アーカイブ済み</Badge>;
  return m.handle ? (
    <Link href={`/${m.handle}`} className="text-xs">
      登録済み
    </Link>
  ) : (
    <span className="text-xs">登録済み</span>
  );
}

export function CaseCell({ c }: { c: GlanceCase | null }) {
  if (!c) return <span className="text-xs text-muted">—</span>;
  return (
    <Link href={`/onoff/cases/${c.id}`} className="flex flex-col text-xs">
      <span>
        {c.kind === "JOIN" ? "入社" : "退職"} {c.done}/{c.total}
      </span>
      <span className="text-muted tabular-nums">{c.nextDue ? `次 ${fmtDate(c.nextDue)}` : "期日なし"}</span>
    </Link>
  );
}
