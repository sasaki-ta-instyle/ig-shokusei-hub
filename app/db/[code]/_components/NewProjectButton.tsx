"use client";
/**
 * 新規プロジェクト（project.create の人にだけ出す。作成は Server Action 側でも assertCan）。作ったらそのページへ移る。
 * agencyMembers を渡された人（agency.manage：管理者・その職制の職制長）には、テンプレート「代行」を出す
 * （相手の会社・数え方・率。給与の負担はこの職制のメンバーごとの率。サーバ側で agency.manage と会社・メンバーを確かめ直す）。
 */
import { useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { ActionForm, Button, Field, IconPicker, Input, Modal, Select, Textarea } from "@/components/ui";
import type { ItemIconKey } from "@/lib/item-icons";
import { PROJECT_STATUS, PROJECT_STATUSES } from "@/lib/status";
import { AGENCY_BASIS_LABEL, agencyShareField } from "@/lib/agency-labels";
import { createProjectAction } from "@/app/p/_lib/actions";

type Opt = { id: number; name: string };

export function NewProjectButton({
  shokuseiId,
  companies,
  owners,
  defaultOwnerId,
  agencyMembers,
  today,
}: {
  shokuseiId: number;
  companies: Opt[];
  /** 主の候補。上長を先に、ほかのメンバーを後ろに出す（主は基本は上長）。 */
  owners: { leads: Opt[]; others: Opt[] };
  defaultOwnerId: number;
  /** 代行のテンプレートを使える人だけ、この職制のメンバー（主な職制・兼務）。null は使えない。 */
  agencyMembers: Opt[] | null;
  /** 今日 'YYYY-MM-DD'（率の適用日の初期値＝今月の 1 日に使う）。 */
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const [icon, setIcon] = useState<ItemIconKey | null>(null);
  const [template, setTemplate] = useState<"" | "agency">("");
  const [basis, setBasis] = useState<"sales_pct" | "salary_share">("sales_pct");
  const agency = template === "agency" && agencyMembers !== null;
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
          setTemplate("");
        }}
        title="新規プロジェクト"
      >
        <ActionForm action={createProjectAction} submitLabel="作成してページを開く" className="flex-col items-stretch">
          <input type="hidden" name="shokuseiId" value={shokuseiId} />
          <input type="hidden" name="icon" value={icon ?? ""} />
          {agencyMembers !== null ? (
            <Select
              label="テンプレート"
              name="template"
              value={template}
              onChange={(e) => setTemplate(e.target.value === "agency" ? "agency" : "")}
              options={[
                { value: "", label: "なし（ふつうのプロジェクト）" },
                { value: "agency", label: "代行（グループ会社からの代行売上）" },
              ]}
            />
          ) : null}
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
          <Select
            label={agency ? "会社（代行の相手）" : "会社"}
            name="companyId"
            placeholder={agency ? "選んでください" : "未設定"}
            required={agency}
            options={companies.map((c) => ({ value: c.id, label: c.name }))}
          />
          {agency ? (
            <div className="flex flex-col gap-3 rounded-[var(--r-sm)] bg-surface-2 p-4">
              <Select
                label="数え方"
                name="agencyBasis"
                value={basis}
                onChange={(e) => setBasis(e.target.value === "salary_share" ? "salary_share" : "sales_pct")}
                options={[
                  { value: "sales_pct", label: `${AGENCY_BASIS_LABEL.sales_pct}（経理・労務の代行）` },
                  { value: "salary_share", label: `${AGENCY_BASIS_LABEL.salary_share}（その会社の業務に関わる人の給与の一部）` },
                ]}
              />
              {basis === "sales_pct" ? (
                <Input
                  label="率（%）"
                  name="agencyRatePct"
                  type="number"
                  min={0.01}
                  max={100}
                  step={0.01}
                  required
                  className="w-32 text-right"
                  hint="毎月、会社の売上の実績 × 率が代行売上になります"
                />
              ) : (
                <Field label="負担の率（%）" hint="入れた人だけ負担の対象。毎月、その人の月収 × 率が代行売上になります（手当・法定福利費は入れない）">
                  <div className="flex flex-col gap-2">
                    {agencyMembers.map((m) => (
                      <label key={m.id} className="flex items-center gap-3 text-sm">
                        <span className="w-32">{m.name}</span>
                        <input name={agencyShareField(m.id)} type="number" min={0.01} max={100} step={0.01} className="input num w-28 text-right" aria-label={`${m.name}の負担の率`} />
                      </label>
                    ))}
                  </div>
                </Field>
              )}
              <Input label="率の適用日" name="agencyEffectiveOn" type="date" required defaultValue={`${today.slice(0, 7)}-01`} className="w-44" hint="この日から率が効きます。率を変えるときはプロジェクトのページで新しい適用日の行を足します" />
              <div className="flex flex-wrap gap-4">
                <Input label="開始日（任意）" name="agencyStartDate" type="date" className="w-44" />
                <Input label="終了日（任意）" name="agencyEndDate" type="date" className="w-44" hint="この期間にかかる月だけ数えます" />
              </div>
            </div>
          ) : null}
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
