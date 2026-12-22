/**
 * 作るアカウント。職制ハブのインフラ（共通のツール・個人のツール・職制インフラ）から、在籍中の人が持っているはずのサービスのうち、
 * 利用中のアカウントが無いもの（lib/onoff/infra-load.ts の loadMissingAccounts。入社のあとに職制長・上長がツールを足したときなど）。
 * 「作る」はその人のページのアカウントの追加を、サービスを選んだ状態で開く。アカウントを作ってもインフラの費用は変えない。
 */
import Link from "next/link";
import { db } from "@/db/client";
import { ButtonLink, EmptyState, PageHeader } from "@/components/ui";
import { reasonLabel } from "@/lib/onoff/infra-accounts";
import { loadMissingAccounts } from "@/lib/onoff/infra-load";
import { ServicesNav } from "../../_components/ServicesNav";
import { SectionTitle } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";

export default async function OnoffMissingAccountsPage() {
  await requireOnoffPage();
  const lines = await loadMissingAccounts(db);
  const byPerson = new Map<number, typeof lines>();
  for (const l of lines) byPerson.set(l.personId, [...(byPerson.get(l.personId) ?? []), l]);

  return (
    <>
      <PageHeader
        eyebrow="ACCOUNTS"
        title="作るアカウント"
        description="職制ハブのツール（共通・個人・職制のインフラ）にあるのに、利用中のアカウントが無いもの。作ると一覧から消えます。"
      />
      <ServicesNav active="missing" />
      {lines.length === 0 ? (
        <EmptyState
          title="作るアカウントはありません。"
          description="サービスの設定で「職制ハブのインフラ」を付けたものだけ見ています。"
        />
      ) : (
        <div className="flex flex-col gap-6">
          {[...byPerson.values()].map((list) => (
            <section key={list[0].personId}>
              <SectionTitle count={list.length}>
                <Link href={`/onoff/people/${list[0].personId}`}>{list[0].personName}</Link>
              </SectionTitle>
              <ul className="flex flex-col gap-2">
                {list.map((l) => (
                  <li key={l.serviceId} className="card flex items-center justify-between gap-4 !py-3">
                    <span className="flex flex-col">
                      <Link href={`/onoff/services/${l.serviceId}`} className="font-medium">
                        {l.serviceName}
                      </Link>
                      <span className="text-xs text-muted">{l.reasons.map(reasonLabel).join("・")}</span>
                    </span>
                    <ButtonLink href={`/onoff/people/${l.personId}?add=${l.serviceId}#add-account`}>作る</ButtonLink>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
