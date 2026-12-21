/**
 * 人のページの「入退社」（onoff.use の人だけ。docs/onoff.md）。入退社の社員台帳（hr_people）でこのメンバーにひも付いた人がいるときだけ出す。
 * 中身：使っているアカウント（サービスと状態）・貸している貸与物・入社・退職の手続き・社員ページへのリンク。
 * 呼ぶ側（PersonPage）が can(viewer, "onoff.use") を確かめてから描く。ここでもう一度確かめ、見られない人には DB から読まない。
 */
import Link from "next/link";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { Badge } from "@/components/ui";
import { can, type Actor } from "@/lib/authz";
import { ACCOUNT_STATUS } from "@/lib/onoff/accounts";
import { HELD_STATUSES, assetLabel } from "@/lib/onoff/assets";
import { CASE_KIND, CASE_STATUS } from "@/lib/onoff/cases";
import { caseBaseLabel } from "@/lib/onoff/dates";
import { Reveal } from "./Reveal";

export async function OnoffBlock({ viewer, memberId }: { viewer: Actor; memberId: number }) {
  if (!can(viewer, "onoff.use", null)) return null;
  const P = schema.hrPeople;
  const [person] = await db.select({ id: P.id, status: P.status }).from(P).where(eq(P.memberId, memberId)).limit(1);
  if (!person) return null;
  const A = schema.hrAccounts;
  const S = schema.hrServices;
  const C = schema.hrCases;
  const [accounts, assets, cases] = await Promise.all([
    db
      .select({ id: A.id, status: A.status, serviceId: S.id, serviceName: S.name })
      .from(A)
      .innerJoin(S, eq(S.id, A.serviceId))
      .where(and(eq(A.personId, person.id), ne(A.status, "DELETED")))
      .orderBy(asc(S.sortOrder), asc(S.id)),
    db
      .select()
      .from(schema.hrAssets)
      .where(and(eq(schema.hrAssets.personId, person.id), inArray(schema.hrAssets.status, [...HELD_STATUSES])))
      .orderBy(asc(schema.hrAssets.category), asc(schema.hrAssets.id)),
    db.select().from(C).where(eq(C.personId, person.id)).orderBy(desc(C.createdAt), desc(C.id)),
  ]);

  return (
    <Reveal title="入退社" note="アカウント・貸与物・入社と退職の手続き">
      <div className="grid grid-cols-3 gap-4">
        <div className="card flex flex-col gap-2">
          <strong className="text-sm">アカウント（{accounts.length}）</strong>
          {accounts.length === 0 ? <p className="text-sm text-muted">ありません。</p> : null}
          <ul className="flex flex-col gap-1 text-sm">
            {accounts.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2">
                <Link href={`/onoff/services/${a.serviceId}`}>{a.serviceName}</Link>
                <Badge tone={a.status === "ACTIVE" ? "success" : "muted"}>{ACCOUNT_STATUS[a.status]}</Badge>
              </li>
            ))}
          </ul>
        </div>
        <div className="card flex flex-col gap-2">
          <strong className="text-sm">貸与物（{assets.length}）</strong>
          {assets.length === 0 ? <p className="text-sm text-muted">ありません。</p> : null}
          <ul className="flex flex-col gap-1 text-sm">
            {assets.map((x) => (
              <li key={x.id}>
                <Link href={`/onoff/assets/${x.id}`}>
                  {x.category}　{assetLabel(x)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div className="card flex flex-col gap-2">
          <strong className="text-sm">入社・退職の手続き</strong>
          {cases.length === 0 ? <p className="text-sm text-muted">ありません。</p> : null}
          <ul className="flex flex-col gap-1 text-sm">
            {cases.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <Link href={`/onoff/cases/${c.id}`}>
                  {CASE_KIND[c.kind]}　{caseBaseLabel(c)}
                </Link>
                {c.status !== "ACTIVE" ? <Badge tone="muted">{CASE_STATUS[c.status]}</Badge> : <Badge tone="info">{CASE_STATUS[c.status]}</Badge>}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-3 text-sm">
        <Link href={`/onoff/people/${person.id}`}>入退社の社員ページを開く</Link>
      </p>
    </Reveal>
  );
}
