import { ActionForm, PageHeader } from "@/components/ui";
import { db } from "@/db/client";
import { loadServiceFormLinks } from "@/lib/onoff/infra-load";
import { loadTeams } from "@/lib/onoff/queries";
import { ServiceFields } from "../../_components/ServiceFields";
import { STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { createService } from "../actions";

export default async function OnoffNewServicePage() {
  await requireOnoffPage();
  const [teams, links] = await Promise.all([loadTeams(), loadServiceFormLinks(db, null)]);
  return (
    <>
      <PageHeader eyebrow="ACCOUNTS" title="サービスを追加" description="新しく契約したサービスを登録します。入社・退職の手順にも、作成・削除の手順が自動で入ります。" />
      <div className="card max-w-4xl">
        <ActionForm action={createService} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
          <ServiceFields teams={teams} links={links} />
        </ActionForm>
      </div>
    </>
  );
}
