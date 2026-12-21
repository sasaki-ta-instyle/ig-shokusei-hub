import type { HrAccountStatus } from "@/db/schema";
import { Field, Input, Select } from "@/components/ui";
import { ACCOUNT_STATUS, type Attrs, type FieldDef } from "@/lib/onoff/accounts";
import { isoDate } from "@/lib/onoff/dates";

export type AccountFormValue = {
  personId: number | null;
  displayName: string;
  loginId: string | null;
  status: HrAccountStatus;
  startedAt: Date | null;
  endedAt: Date | null;
  note: string | null;
  attrs: Attrs;
};

/** アカウント 1 件の入力欄（新規・編集で共通）。people を渡すと社員を選べる（personFixed なら出さない）。 */
export function AccountFields({
  fields,
  people,
  a,
  personFixed,
}: {
  fields: FieldDef[];
  people?: { id: number; name: string; status: string }[];
  a?: AccountFormValue;
  personFixed?: boolean;
}) {
  const attrs = a?.attrs ?? {};
  const one = (k: string) => {
    const x = Object.hasOwn(attrs, k) ? attrs[k] : undefined;
    return typeof x === "string" ? x : "";
  };
  return (
    <>
      <div className="grid grid-cols-3 gap-4">
        {people && !personFixed ? (
          <Select
            label="社員"
            name="personId"
            defaultValue={a?.personId ?? ""}
            placeholder="社員に紐づけない（共有アカウントなど）"
            options={people.map((p) => ({ value: p.id, label: `${p.name}${p.status === "LEFT" ? "（退職）" : ""}` }))}
          />
        ) : null}
        <Input label="表示名" name="displayName" defaultValue={a?.displayName} placeholder="空欄なら社員名" />
        <Input label="メール / ID" name="loginId" defaultValue={a?.loginId ?? ""} placeholder="空欄なら社員のアドレス" />
        <Select
          label="状態"
          name="status"
          defaultValue={a?.status ?? "ACTIVE"}
          options={Object.entries(ACCOUNT_STATUS).map(([k, v]) => ({ value: k, label: v }))}
        />
        <Input label="開始日" name="startedAt" type="date" defaultValue={isoDate(a?.startedAt)} />
        <Input label="終了日" name="endedAt" type="date" defaultValue={isoDate(a?.endedAt)} />
        {fields
          .filter((f) => f.type !== "multi")
          .map((f) =>
            f.type === "select" ? (
              <Select
                key={f.key}
                label={f.label}
                name={`attr.${f.key}`}
                defaultValue={one(f.key)}
                placeholder="—"
                options={[...new Set([...(one(f.key) && !f.options?.includes(one(f.key)) ? [one(f.key)] : []), ...(f.options ?? [])])].map((o) => ({ value: o, label: o }))}
              />
            ) : (
              <Input key={f.key} label={f.label} name={`attr.${f.key}`} defaultValue={one(f.key)} />
            ),
          )}
      </div>
      {fields
        .filter((f) => f.type === "multi")
        .map((f) => {
          const raw = Object.hasOwn(attrs, f.key) ? attrs[f.key] : undefined;
          const cur = Array.isArray(raw) ? raw : [];
          return (
            <Field key={f.key} label={f.label}>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {[...new Set([...(f.options ?? []), ...cur])].map((o) => (
                  <label key={o} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name={`attr.${f.key}`} value={o} defaultChecked={cur.includes(o)} /> {o}
                  </label>
                ))}
              </div>
            </Field>
          );
        })}
      <Input label="メモ" name="note" defaultValue={a?.note ?? ""} placeholder="パスワードは書かないでください" />
    </>
  );
}
