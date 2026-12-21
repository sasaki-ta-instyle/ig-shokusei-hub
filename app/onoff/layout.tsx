/**
 * 入退社（/onoff。docs/onoff.md）。onoff.use の人だけ（それ以外は 403）。中の切り替えはタブ。
 * 各ページと Server Action も入口で同じ判定をする（このレイアウトは見た目の入口）。
 */
import type { Metadata } from "next";
import { count, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { can } from "@/lib/authz";
import { requireOnoffPage } from "./_lib/guard";
import { OnoffTabs } from "./_components/OnoffTabs";

export const metadata: Metadata = { title: "入退社 | 職制ハブ" };

export default async function OnoffLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireOnoffPage();
  const [{ n }] = await db.select({ n: count() }).from(schema.hrIntakeSubmissions).where(eq(schema.hrIntakeSubmissions.status, "NEW"));
  return (
    <div className="flex flex-col gap-6">
      <div>
        <OnoffTabs admin={can(actor, "onoff.admin", null)} intakeNew={n} />
      </div>
      <div>{children}</div>
    </div>
  );
}
