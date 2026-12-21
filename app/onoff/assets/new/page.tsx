import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, PageHeader } from "@/components/ui";
import { AssetFields } from "../../_components/AssetFields";
import { BackLink, STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { createAsset } from "../actions";

export default async function OnoffNewAssetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOnoffPage();
  const sp = await searchParams;
  const P = schema.hrPeople;
  const people = await db
    .select({ id: P.id, name: P.name, status: P.status, company: P.company })
    .from(P)
    .where(eq(P.status, "ACTIVE"))
    .orderBy(sql`${P.nameKana} asc nulls last`, asc(P.id));
  const c = Object.hasOwn(sp, "c") && typeof sp.c === "string" ? sp.c : undefined;
  return (
    <>
      <BackLink>
        <Link href="/onoff/assets">← 貸与物</Link>
      </BackLink>
      <PageHeader eyebrow="ASSETS" title="貸与物を追加" />
      <div className="card max-w-4xl">
        <ActionForm action={createAsset} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
          <AssetFields people={people} defaultCategory={c} />
        </ActionForm>
      </div>
    </>
  );
}
