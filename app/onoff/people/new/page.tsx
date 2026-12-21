import { ActionForm, PageHeader } from "@/components/ui";
import { PersonFields } from "../../_components/PersonFields";
import { STACK_FORM } from "../../_components/ui";
import { requireOnoffPage } from "../../_lib/guard";
import { createPerson } from "../actions";

export default async function OnoffNewPersonPage() {
  await requireOnoffPage();
  return (
    <>
      <PageHeader
        eyebrow="PEOPLE"
        title="社員を追加"
        description="入社の手順を使わない人（アルバイトで労務の手続きだけの人など）を登録します。手順を進めたい人は「入社・退職者」から登録してください（社員にも自動で入ります）。"
      />
      <div className="card max-w-4xl">
        <ActionForm action={createPerson} submitLabel="追加" className={`${STACK_FORM} gap-4`}>
          <PersonFields />
        </ActionForm>
      </div>
    </>
  );
}
