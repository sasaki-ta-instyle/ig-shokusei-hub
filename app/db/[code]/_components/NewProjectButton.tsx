"use client";
/** 新規プロジェクト（project.create の人にだけ出す。作成は Server Action 側でも assertCan）。作ったらそのページへ移る。 */
import { useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { ActionForm, Button, Input, Modal, Select } from "@/components/ui";
import { PROJECT_STATUS, PROJECT_STATUSES } from "@/lib/status";
import { createProjectAction } from "@/app/p/_lib/actions";

export function NewProjectButton({ shokuseiId, companies }: { shokuseiId: number; companies: { id: number; name: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" icon={<Plus size={16} />} onClick={() => setOpen(true)}>
        新規プロジェクト
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="新規プロジェクト">
        <ActionForm action={createProjectAction} submitLabel="作成してページを開く" className="flex-col items-stretch">
          <input type="hidden" name="shokuseiId" value={shokuseiId} />
          <Input label="プロジェクト名" name="name" required autoFocus />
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
