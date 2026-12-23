"use client";
/**
 * プロジェクトの提案の操作（職制 DB の「提案」のタブ）。保存はすべて Server Action 側で権限（proposal.*）と中身を確かめ直す。
 * - 提案する人（proposal.create）：「プロジェクトを提案する」
 * - 出した本人（返事待ちのあいだ）：直す・取り下げる
 * - 職制長・上長（proposal.decide）：始める（中身を整えてプロジェクトを作る）・見送る（理由が要る）
 */
import { useState } from "react";
import { Lightbulb } from "@phosphor-icons/react";
import { ActionForm, Button, Field, IconPicker, Input, Modal, Textarea } from "@/components/ui";
import type { ItemIconKey } from "@/lib/item-icons";
import {
  approveProposalAction,
  createProposalAction,
  declineProposalAction,
  updateProposalAction,
  withdrawProposalAction,
} from "@/app/db/_lib/proposal-actions";

type Opt = { id: number; name: string };
type BrandOpt = { id: number; companyId: number; name: string; archived: boolean };

export type ProposalDraft = {
  id: number;
  name: string;
  icon: string | null;
  companyId: number | null;
  brandId: number | null;
  kgi: string | null;
  budgetHours: string | null;
  reason: string;
};

/** 名前・アイコン・会社・ブランド・KGI・予算時間（提案・直す・始めるで共通）。 */
function ProjectFields({ draft, companies, brands, withReason }: { draft: ProposalDraft | null; companies: Opt[]; brands: BrandOpt[]; withReason: boolean }) {
  const [icon, setIcon] = useState<ItemIconKey | null>((draft?.icon as ItemIconKey | null) ?? null);
  const [companyId, setCompanyId] = useState<number | null>(draft?.companyId ?? null);
  const brandOpts = brands.filter((b) => b.companyId === companyId && (!b.archived || b.id === draft?.brandId));
  return (
    <>
      <input type="hidden" name="icon" value={icon ?? ""} />
      <Field label="プロジェクト名" htmlFor={`proposal-name-${draft?.id ?? "new"}`}>
        <div className="flex items-center gap-2">
          <IconPicker icon={icon} onChange={setIcon} size={20} />
          <input id={`proposal-name-${draft?.id ?? "new"}`} name="name" className="input flex-1" required maxLength={200} defaultValue={draft?.name ?? ""} />
        </div>
      </Field>
      {withReason ? (
        <Textarea label="なぜやるか" name="reason" rows={3} required maxLength={2000} defaultValue={draft?.reason ?? ""} hint="だれの、どんな困りごと・機会か。やるとどうなるか" />
      ) : null}
      <Textarea label="KGI" name="kgi" rows={2} maxLength={1000} defaultValue={draft?.kgi ?? ""} hint="クライアントにとっての結果。数字で測れる形で（あとからでも書けます）" />
      <Field label="会社" htmlFor={`proposal-company-${draft?.id ?? "new"}`}>
        <select
          id={`proposal-company-${draft?.id ?? "new"}`}
          name="companyId"
          className="select"
          value={companyId ?? ""}
          onChange={(e) => setCompanyId(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">未設定</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      {brandOpts.length > 0 ? (
        <Field label="ブランド（任意）" htmlFor={`proposal-brand-${draft?.id ?? "new"}`}>
          <select id={`proposal-brand-${draft?.id ?? "new"}`} name="brandId" className="select" defaultValue={draft?.brandId ?? ""} key={companyId ?? 0}>
            <option value="">なし</option>
            {brandOpts.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Input
        label="予算時間（任意）"
        name="budgetHours"
        type="number"
        min={0}
        step={0.5}
        className="w-32 text-right"
        defaultValue={draft?.budgetHours ? Number(draft.budgetHours) : ""}
        hint="このプロジェクトに使ってよいと思う時間（0.5 刻み）"
      />
    </>
  );
}

export function NewProposalButton({ shokuseiId, companies, brands }: { shokuseiId: number; companies: Opt[]; brands: BrandOpt[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="primary" icon={<Lightbulb size={16} />} onClick={() => setOpen(true)}>
        プロジェクトを提案する
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="プロジェクトを提案する">
        <p className="mb-4 text-sm text-muted">職制長・上長が「始める」と、この中身でプロジェクトができます。主はあなたです。</p>
        <ActionForm action={createProposalAction} submitLabel="提案する" className="flex-col items-stretch" onSuccess={() => setOpen(false)}>
          <input type="hidden" name="shokuseiId" value={shokuseiId} />
          <ProjectFields draft={null} companies={companies} brands={brands} withReason />
        </ActionForm>
      </Modal>
    </>
  );
}

/** 出した本人：直す・取り下げる。 */
export function OwnProposalActions({ draft, companies, brands }: { draft: ProposalDraft; companies: Opt[]; brands: BrandOpt[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        直す
      </Button>
      <ActionForm action={withdrawProposalAction} submitLabel="取り下げる" submitVariant="secondary" confirmMessage={`「${draft.name}」の提案を取り下げますか？`}>
        <input type="hidden" name="proposalId" value={draft.id} />
      </ActionForm>
      <Modal open={open} onClose={() => setOpen(false)} title="提案を直す">
        <ActionForm action={updateProposalAction} submitLabel="保存" className="flex-col items-stretch" onSuccess={() => setOpen(false)}>
          <input type="hidden" name="proposalId" value={draft.id} />
          <ProjectFields draft={draft} companies={companies} brands={brands} withReason />
        </ActionForm>
      </Modal>
    </div>
  );
}

/** 職制長・上長：始める（中身を整えてプロジェクトを作る）・見送る（理由）。 */
export function DecideProposalActions({ draft, proposerName, companies, brands }: { draft: ProposalDraft; proposerName: string; companies: Opt[]; brands: BrandOpt[] }) {
  const [mode, setMode] = useState<"approve" | "decline" | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="primary" onClick={() => setMode("approve")}>
        始める
      </Button>
      <Button size="sm" variant="secondary" onClick={() => setMode("decline")}>
        見送る
      </Button>
      <Modal open={mode === "approve"} onClose={() => setMode(null)} title="提案を始める">
        <p className="mb-4 text-sm text-muted">この中身でプロジェクトを作ります（ステータスは未着手）。主と作った人は提案した人（{proposerName}）で、メンバーにも入ります。中身はここで整えられます。</p>
        <ActionForm action={approveProposalAction} submitLabel="始める（プロジェクトを作る）" className="flex-col items-stretch">
          <input type="hidden" name="proposalId" value={draft.id} />
          <ProjectFields draft={draft} companies={companies} brands={brands} withReason={false} />
        </ActionForm>
      </Modal>
      <Modal open={mode === "decline"} onClose={() => setMode(null)} title="提案を見送る">
        <ActionForm action={declineProposalAction} submitLabel="見送る" className="flex-col items-stretch" onSuccess={() => setMode(null)}>
          <input type="hidden" name="proposalId" value={draft.id} />
          <Textarea label="見送る理由" name="declineReason" rows={3} required maxLength={2000} hint={`提案した人（${proposerName}）に届きます。次にどうすればよいかも書くと伝わります`} />
        </ActionForm>
      </Modal>
    </div>
  );
}
