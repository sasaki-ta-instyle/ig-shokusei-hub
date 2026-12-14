"use client";
/** 新規プロジェクト（project.create の人にだけ出す。作成は Server Action 側でも assertCan）。作ったらそのページへ移る。 */
import { useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { ActionForm, Button, Field, IconPicker, Modal, Select, Textarea } from "@/components/ui";
import type { ItemIconKey } from "@/lib/item-icons";
import { PROJECT_STATUS, PROJECT_STATUSES } from "@/lib/status";
import { createProjectAction } from "@/app/p/_lib/actions";

type Opt = { id: number; name: string };

export function NewProjectButton({
  shokuseiId,
  companies,
  owners,
  defaultOwnerId,
}: {
  shokuseiId: number;
  companies: Opt[];
  /** 主の候補。上長を先に、ほかのメンバーを後ろに出す（主は基本は上長）。 */
  owners: { leads: Opt[]; others: Opt[] };
  defaultOwnerId: number;
}) {
  const [open, setOpen] = useState(false);
  const [icon, setIcon] = useState<ItemIconKey | null>(null);
  return (
    <>
      <Button variant="primary" icon={<Plus size={16} />} onClick={() => setOpen(true)}>
        新規プロジェクト
      </Button>
      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          setIcon(null);
        }}
        title="新規プロジェクト"
      >
        <ActionForm action={createProjectAction} submitLabel="作成してページを開く" className="flex-col items-stretch">
          <input type="hidden" name="shokuseiId" value={shokuseiId} />
          <input type="hidden" name="icon" value={icon ?? ""} />
          <Field label="プロジェクト名" htmlFor="new-project-name" hint="左のボタンでアイコンを選べます（あとからでも変えられます）">
            <div className="flex items-center gap-2">
              <IconPicker icon={icon} onChange={setIcon} size={20} />
              <input id="new-project-name" name="name" className="input flex-1" required autoFocus />
            </div>
          </Field>
          <Textarea label="KGI" name="kgi" rows={2} hint="クライアントにとっての結果。数字で測れる形で（あとからでも書けます）" />
          <Field label="主" htmlFor="new-project-owner" hint="KGI を持つ人。基本はこの職制の上長">
            <select id="new-project-owner" name="ownerMemberId" className="select" defaultValue={defaultOwnerId}>
              {owners.leads.length > 0 ? (
                <optgroup label="上長">
                  {owners.leads.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {owners.others.length > 0 ? (
                <optgroup label="ほかのメンバー">
                  {owners.others.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {[...owners.leads, ...owners.others].some((m) => m.id === defaultOwnerId) ? null : (
                <option value={defaultOwnerId}>自分</option>
              )}
            </select>
          </Field>
          <Select label="会社" name="companyId" placeholder="未設定" options={companies.map((c) => ({ value: c.id, label: c.name }))} />
          <Select
            label="ステータス"
            name="status"
            defaultValue="todo"
            options={PROJECT_STATUSES.filter((s) => s !== "archived").map((s) => ({ value: s, label: PROJECT_STATUS[s].label }))}
          />
        </ActionForm>
      </Modal>
    </>
  );
}
