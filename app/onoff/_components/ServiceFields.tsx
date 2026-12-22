import type { HrService, HrTeam } from "@/db/schema";
import { Field, Input, Select, Textarea } from "@/components/ui";
import { serviceFields } from "@/lib/onoff/accounts";
import { BILLINGS } from "@/lib/onoff/contracts";
import { isoDate } from "@/lib/onoff/dates";
import type { ServiceFormLinks } from "@/lib/onoff/infra-load";
import { COMPANIES, EMPLOYMENTS } from "@/lib/onoff/options";
import { FieldsEditor } from "./FieldsEditor";
import { Check } from "./ui";

/** サービスの入力欄（新規・編集で共通）。links は入社の既定と「作るアカウント」に使う、職制ハブのインフラ・職制とのつながり。 */
export function ServiceFields({ teams, s, links }: { teams: HrTeam[]; s?: HrService; links: ServiceFormLinks }) {
  return (
    <>
      <div className="grid grid-cols-3 gap-4">
        <Input label="サービス名 *" name="name" required defaultValue={s?.name} placeholder="例: Canva" />
        <Select
          label="担当区分 *"
          name="teamId"
          required
          defaultValue={s?.teamId ?? teams.find((t) => t.key === "it")?.id ?? ""}
          placeholder={teams.length ? undefined : "担当区分がありません"}
          options={teams.map((t) => ({ value: t.id, label: t.name }))}
        />
        <Input
          label="契約アカウント総数"
          name="seatLimit"
          type="number"
          min={0}
          defaultValue={s?.seatLimit ?? ""}
          placeholder="1アカウントごとの契約なら"
          hint="買っている席数。月額はこの数 × 1アカウントあたりの月額で計算し、空き席も出します"
        />
      </div>
      <div className="grid grid-cols-4 gap-4">
        <Input label="次の更新日" name="renewalDate" type="date" defaultValue={isoDate(s?.renewalDate)} />
        <Select label="支払い" name="billing" defaultValue={s?.billing ?? ""} placeholder="—" options={BILLINGS.map((b) => ({ value: b, label: b }))} />
        <Input label="1アカウントあたりの月額（円）" name="unitPrice" type="number" min={0} defaultValue={s?.unitPrice ?? ""} placeholder="年払いなら12で割った額" />
        <Input label="人数によらない月額（円）" name="fixedPrice" type="number" min={0} defaultValue={s?.fixedPrice ?? ""} />
      </div>
      <Input label="管理画面の URL" name="adminUrl" type="url" defaultValue={s?.adminUrl ?? ""} placeholder="https://" />
      <Field
        label="入社・退職の手順"
        hint="作成手順にチェックすると、このサービスの利用者に自動で追加されます。削除手順は、退職する人がアカウントを持っているときだけ出ます。"
      >
        <Check
          name="autoTasks"
          defaultChecked={s?.autoTasks ?? true}
          label="入社時の「アカウントを作成する」、退職時の「アカウントを削除する」を自動で手順に入れる"
        />
      </Field>
      <Field label="入社時に作る対象の雇用区分（何も選ばなければ全員）">
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {EMPLOYMENTS.map((e) => (
            <Check key={e} name="employments" value={e} defaultChecked={s?.employments.includes(e)} label={e} />
          ))}
        </div>
      </Field>
      <Field label="入社時に作る対象の会社（何も選ばなければ全社）">
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {COMPANIES.map((c) => (
            <Check key={c} name="companies" value={c} defaultChecked={s?.companies.includes(c)} label={c} />
          ))}
        </div>
      </Field>
      <Field
        label="入社のときに最初から選ぶ"
        hint="入社の登録で、ここで決めた人にはチェックが入った状態で出ます（外すこともできます）。会社・雇用区分の条件も効きます。"
      >
        <input type="hidden" name="linksShown" value="1" />
        <Check name="defaultOnJoin" defaultChecked={s?.defaultOnJoin ?? false} label="全員（SmartHR・Jinjer など、職制ハブのインフラに載らないもの）" />
      </Field>
      <Field label="主な職制がこの職制の人だけ、入社のときに最初から選ぶ" hint="Dialpad のように、職制で契約が分かれるものに使います。兼務の職制では選びません。">
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {links.shokuseiOptions.map((k) => (
            <Check
              key={k.id}
              name="shokuseiIds"
              value={String(k.id)}
              defaultChecked={links.shokuseiIds.includes(k.id)}
              label={
                <>
                  {k.name}
                  {k.otherServices.length ? <span className="ml-1 text-xs text-muted">（{k.otherServices.join("・")}でも選択）</span> : null}
                </>
              }
            />
          ))}
        </div>
      </Field>
      <Field
        label="職制ハブのインフラ"
        hint="共通のツール・個人のツール・職制インフラの名前を付けると、その人の入社のときに最初から選び、アカウントが無ければ「作るアカウント」に出ます。1 つの名前は 1 つのサービスにだけ付けられます。"
      >
        {links.infraOptions.length === 0 ? (
          <p className="text-sm text-muted">職制ハブにインフラの名前がまだありません。</p>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {links.infraOptions.map((o) =>
              o.otherService ? (
                <span key={o.name} className="flex items-start gap-2 text-sm text-muted">
                  <input type="checkbox" disabled className="mt-1" aria-label={`${o.name}（${o.otherService}に付いています）`} />
                  <span>
                    {o.name}
                    <span className="ml-1 text-xs">（{o.otherService}に付いています）</span>
                  </span>
                </span>
              ) : (
                <Check
                  key={o.name}
                  name="infraNames"
                  value={o.name}
                  defaultChecked={links.infraNames.includes(o.name)}
                  label={
                    <>
                      {o.name}
                      <span className="ml-1 text-xs text-muted">{o.kinds.join("・")}</span>
                    </>
                  }
                />
              ),
            )}
          </div>
        )}
      </Field>
      <Field label="このサービスだけの項目">
        <FieldsEditor initial={s ? serviceFields(s) : []} />
      </Field>
      <Textarea label="メモ（契約・更新日など）" name="note" rows={3} defaultValue={s?.note ?? ""} />
    </>
  );
}
