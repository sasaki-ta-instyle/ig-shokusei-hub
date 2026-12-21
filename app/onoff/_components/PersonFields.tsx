import type { HrPerson } from "@/db/schema";
import { Input, Select, Textarea } from "@/components/ui";
import { isoDate } from "@/lib/onoff/dates";
import { COMPANIES, EMPLOYMENTS } from "@/lib/onoff/options";

/** 社員の入力欄（新規・編集で共通）。 */
export function PersonFields({ p }: { p?: HrPerson }) {
  const extra = p?.emails.filter((e) => e !== p.email).join("\n") ?? "";
  return (
    <>
      <div className="grid grid-cols-3 gap-4">
        <Input label="氏名 *" name="name" required defaultValue={p?.name} />
        <Input label="フリガナ" name="nameKana" defaultValue={p?.nameKana ?? ""} />
        <Input label="社員番号" name="employeeNo" defaultValue={p?.employeeNo ?? ""} placeholder="SmartHR の番号など" />
        <Input label="所属会社" name="company" list="onoff-company-list" defaultValue={p?.company ?? ""} />
        <Input label="所属・部署" name="department" defaultValue={p?.department ?? ""} />
        <Input label="雇用区分" name="employment" list="onoff-employment-list" defaultValue={p?.employment ?? ""} />
        <Select
          label="在籍状況"
          name="status"
          defaultValue={p?.status ?? "ACTIVE"}
          options={[
            { value: "ACTIVE", label: "在籍" },
            { value: "LEFT", label: "退職" },
          ]}
        />
        <Input label="入社日" name="joinDate" type="date" defaultValue={isoDate(p?.joinDate)} />
        <Input label="退職日" name="leaveDate" type="date" defaultValue={isoDate(p?.leaveDate)} />
      </div>
      <datalist id="onoff-company-list">
        {COMPANIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <datalist id="onoff-employment-list">
        {EMPLOYMENTS.map((e) => (
          <option key={e} value={e} />
        ))}
      </datalist>
      <div className="grid grid-cols-3 gap-4">
        <Input label="メールアドレス" name="email" type="email" defaultValue={p?.email ?? ""} />
        <div className="col-span-2">
          <Textarea label="ほかのアドレス（アカウントの照合用・改行区切り）" name="emails" rows={2} defaultValue={extra} />
        </div>
      </div>
      <Input label="メモ" name="note" defaultValue={p?.note ?? ""} />
    </>
  );
}
