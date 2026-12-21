/**
 * 手順ひな形の入力欄（追加・編集で共通。ig-onoff の TemplateFields）。
 */
import type { HrCaseKind, HrTaskTemplate, HrTeam } from "@/db/schema";
import { Input, Select, Textarea } from "@/components/ui";
import { COMPANIES, EMPLOYMENTS, HUB_KEY_KIND, TEMPLATE_INPUT_KEYS, isHubKey } from "@/lib/onoff/options";
import { Check } from "../../_components/ui";

const ANCHORS = [
  { value: "NONE", label: "期日なし（確定後すぐ）" },
  { value: "JOIN_DATE", label: "入社日から" },
  { value: "LAST_DAY", label: "最終出勤日から" },
  { value: "LEAVE_DATE", label: "退職日から" },
];

export function TemplateFields({ teams, t, kind }: { teams: HrTeam[]; t?: HrTaskTemplate; kind: HrCaseKind }) {
  const p = `tpl-${t?.id ?? `new-${kind}`}`;
  return (
    <>
      <Input label="やること *" id={`${p}-title`} name="title" required maxLength={200} defaultValue={t?.title} />
      <div className="grid grid-cols-3 gap-4">
        <Select
          label="担当区分 *"
          id={`${p}-team`}
          name="teamId"
          required
          defaultValue={t?.teamId ?? ""}
          options={[{ value: "", label: "選んでください", disabled: true }, ...teams.map((tm) => ({ value: tm.id, label: tm.name }))]}
        />
        <Input label="大項目" id={`${p}-category`} name="category" defaultValue={t?.category ?? ""} placeholder="例: アカウント作成" />
        <Input label="完了の条件" id={`${p}-done`} name="doneCondition" defaultValue={t?.doneCondition ?? ""} placeholder="例: 送付完了" />
      </div>
      <div className="grid grid-cols-3 gap-4">
        <Select label="期日の起点" id={`${p}-anchor`} name="anchor" defaultValue={t?.anchor ?? (kind === "LEAVE" ? "LEAVE_DATE" : "JOIN_DATE")} options={ANCHORS} />
        <div className="flex flex-col gap-2">
          <Input label="日数（前はマイナス）" id={`${p}-offset`} name="offsetDays" type="number" defaultValue={t?.offsetDays ?? 0} />
          <Check name="businessDays" label="土日・祝日を除いて数える" defaultChecked={t?.businessDays} />
        </div>
        <Input label="表示するタイミング" id={`${p}-timing`} name="timing" defaultValue={t?.timing ?? ""} placeholder="空欄なら日数から自動" />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="field-label">対象の雇用区分（何も選ばなければ全員）</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {EMPLOYMENTS.map((e) => (
            <Check key={e} name="employments" value={e} label={e} defaultChecked={t?.employments.includes(e)} />
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="field-label">対象の会社（何も選ばなければ全社）</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {COMPANIES.map((c) => (
            <Check key={c} name="companies" value={c} label={c} defaultChecked={t?.companies.includes(c)} />
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-3 gap-4">
        <Select
          label="手順の中で入力させる値"
          id={`${p}-input`}
          name="inputKey"
          defaultValue={t?.inputKey ?? ""}
          options={[{ value: "", label: "なし" }, ...Object.entries(TEMPLATE_INPUT_KEYS).filter(([k]) => !isHubKey(k) || HUB_KEY_KIND[k] === kind).map(([k, x]) => ({ value: k, label: x }))]}
        />
        <Input label="並び順" id={`${p}-sort`} name="sortOrder" type="number" min={0} defaultValue={t?.sortOrder ?? ""} placeholder="空欄なら最後" hint="同じ期日の中での順番（小さいほど上）" />
      </div>
      <Textarea label="補足（手順を開くと表示）" id={`${p}-note`} name="note" defaultValue={t?.note ?? ""} />
      <Check name="applyToActive" label="進行中の人のうち、条件に合い、まだこの手順が無い人にも追加する" />
    </>
  );
}
