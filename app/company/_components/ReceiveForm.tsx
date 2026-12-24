/**
 * 会社DB のプロジェクトを職制DB で「受ける」フォーム（spec §11「職制DB とつなぐ」）。主を選んで押す。
 * 出すのは company.linkProject の人だけ（呼ぶ側で判定）。保存は app/company/[id]/actions.ts の receiveSheetProjectAction（サーバで再判定）。
 */
import { ActionForm } from "@/components/ui";
import { receiveSheetProjectAction } from "@/app/company/[id]/actions";

export type OwnerChoice = { id: number; name: string };

export function ReceiveForm({
  companyId,
  pjId,
  owners,
  defaultOwnerId,
}: {
  companyId: number;
  pjId: string;
  owners: { leads: OwnerChoice[]; others: OwnerChoice[] };
  defaultOwnerId: number;
}) {
  const all = [...owners.leads, ...owners.others];
  return (
    <ActionForm action={receiveSheetProjectAction} submitLabel="受ける" submitVariant="secondary" className="receive-form relative z-10 flex-nowrap">
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="pjId" value={pjId} />
      {all.length > 0 ? (
        <select name="ownerMemberId" className="select !w-auto" defaultValue={defaultOwnerId} aria-label="主">
          {owners.leads.length > 0 ? (
            <optgroup label="上長">
              {owners.leads.map((m) => (
                <option key={m.id} value={m.id}>主：{m.name}</option>
              ))}
            </optgroup>
          ) : null}
          {owners.others.length > 0 ? (
            <optgroup label="メンバー">
              {owners.others.map((m) => (
                <option key={m.id} value={m.id}>主：{m.name}</option>
              ))}
            </optgroup>
          ) : null}
        </select>
      ) : null}
    </ActionForm>
  );
}
