/**
 * 貸与物 1 件。編集・返却された・変更履歴・その他の項目・備考。
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq, or, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { ActionForm, Badge, Card, PageHeader } from "@/components/ui";
import { HELD_STATUSES, assetAttrs, holderLabel } from "@/lib/onoff/assets";
import { loadAuditLogs } from "@/lib/onoff/queries";
import { AssetFields } from "../../_components/AssetFields";
import { BackLink, Fold, History, STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { returnAsset, updateAsset } from "../actions";

export default async function OnoffAssetPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnoffPage();
  const { id: raw } = await params;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const T = schema.hrAssets;
  const P = schema.hrPeople;
  const [row] = await db
    .select({ a: T, person: { id: P.id, name: P.name, status: P.status } })
    .from(T)
    .leftJoin(P, eq(P.id, T.personId))
    .where(eq(T.id, Number(raw)));
  if (!row) notFound();
  const a = { ...row.a, person: row.person };
  const [people, logs] = await Promise.all([
    db
      .select({ id: P.id, name: P.name, status: P.status, company: P.company })
      .from(P)
      .where(a.personId ? or(eq(P.status, "ACTIVE"), eq(P.id, a.personId)) : eq(P.status, "ACTIVE"))
      .orderBy(sql`${P.nameKana} asc nulls last`, asc(P.id)),
    loadAuditLogs({ entity: "asset", entityId: a.id }),
  ]);
  const attrs = Object.entries(assetAttrs(a));

  return (
    <>
      <BackLink>
        <Link href={`/onoff/assets?c=${encodeURIComponent(a.category)}`}>← 貸与物（{a.category}）</Link>
      </BackLink>
      <PageHeader
        eyebrow={`${a.category}・${a.status}`}
        title={a.assetNo || "（番号なし）"}
        description={[a.name, a.spec].filter(Boolean).join("・") || undefined}
        actions={
          (a.personId || a.holder) && HELD_STATUSES.includes(a.status) ? (
            <ActionForm action={returnAsset} submitLabel="返却された（保管にする）" submitVariant="secondary">
              <input type="hidden" name="id" value={a.id} />
            </ActionForm>
          ) : undefined
        }
      />
      <p className="-mt-4 mb-6 text-sm">
        利用者：
        {a.person ? <Link href={`/onoff/people/${a.person.id}`}>{a.person.name}</Link> : holderLabel(a) || "なし"}
        {a.person?.status === "LEFT" ? (
          <span className="ml-1">
            <Badge tone="error">退職</Badge>
          </span>
        ) : null}
        {a.place ? <span className="text-muted">　{a.place}</span> : null}
      </p>

      <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-6">
        <div className="flex flex-col gap-6">
          <div className="card">
            <ActionForm action={updateAsset} submitLabel="保存" className={`${STACK_FORM} gap-4`}>
              <input type="hidden" name="id" value={a.id} />
              <AssetFields people={people} a={a} />
            </ActionForm>
          </div>
          <Fold title="変更履歴" open>
            <History logs={logs} />
          </Fold>
        </div>
        <aside className="flex flex-col gap-4">
          {attrs.length > 0 ? (
            <Card title="その他の項目">
              <ul className="flex flex-col gap-1 text-sm">
                {attrs.map(([k, v]) => (
                  <li key={k}>
                    <span className="text-muted">{k}：</span>
                    {v}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {a.note ? <div className="card whitespace-pre-wrap text-sm">{a.note}</div> : null}
        </aside>
      </div>
    </>
  );
}
