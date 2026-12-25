"use client";
/**
 * メンバーの雇用区分（社員・アルバイト・派遣・業務委託）の今の値・履歴・記録・取り消し。入退社の社員ページ（雇用区分の持ち主）で使う。
 * 管理 → メンバー には今の値と履歴を出すだけ（EmploymentBadge）。
 * 社員以外（アルバイト・派遣・業務委託）の週は、職制 PL で人件費に入れず社員以外の人件費で持つ。
 * 今の値（current）はサーバで出して渡す（lib/pl/wage.ts の employmentOn）。権限は保存側（app/admin/employment-actions.ts）で確かめる。
 */
import { ActionForm, Badge, Input, Select, Table, Td, Th } from "@/components/ui";
import type { EmploymentCategory } from "@/db/schema";
import { formatDate } from "@/lib/format";
import type { BadgeTone } from "@/lib/status";
import { EMPLOYMENT_CATEGORIES, EMPLOYMENT_CATEGORY_LABEL } from "@/lib/master-labels";
import { addEmploymentChange, deleteEmploymentChange } from "../employment-actions";

export type EmploymentRowView = { id: number; effectiveOn: string; category: EmploymentCategory; note: string | null };

const OPTIONS = EMPLOYMENT_CATEGORIES.map((c) => ({ value: c, label: EMPLOYMENT_CATEGORY_LABEL[c] }));

/** 雇用区分ごとの札の色。社員は地の色、社員以外は区分ごとに色を変えて一目で分かるようにする。 */
export const EMPLOYMENT_CATEGORY_TONE: Record<EmploymentCategory, BadgeTone> = {
  employee: "default",
  part_time: "success",
  dispatch: "info",
  contractor: "warning",
};

export function EmploymentBadge({ category }: { category: EmploymentCategory }) {
  return <Badge tone={EMPLOYMENT_CATEGORY_TONE[category]}>{EMPLOYMENT_CATEGORY_LABEL[category]}</Badge>;
}

export function EmploymentEditor({
  memberId,
  rows,
  current,
  today,
}: {
  memberId: number;
  rows: readonly EmploymentRowView[];
  current: EmploymentCategory;
  today: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-center gap-2 text-sm">
        今の雇用区分 <EmploymentBadge category={current} />
      </p>
      <p className="text-xs text-muted">社員以外（アルバイト・派遣・業務委託）の期間は、職制 PL で人件費に入らず、社員以外の人件費で持ちます。記録が無い人は社員です。</p>
      {rows.length > 0 ? (
        <Table
          dense
          head={
            <tr>
              <Th className="whitespace-nowrap">適用日</Th>
              <Th>雇用区分・メモ</Th>
              <Th className="w-px" />
            </tr>
          }
        >
          {rows.map((r) => (
            <tr key={r.id}>
              <Td className="tabular-nums whitespace-nowrap">{formatDate(r.effectiveOn, { withYear: true })}</Td>
              <Td>
                {EMPLOYMENT_CATEGORY_LABEL[r.category]}
                {r.note ? <span className="block text-xs text-muted">{r.note}</span> : null}
              </Td>
              <Td className="w-px">
                <ActionForm action={deleteEmploymentChange} submitLabel="消す" submitVariant="secondary" confirmMessage="この雇用区分の行を消します。よろしいですか？">
                  <input type="hidden" name="memberId" value={memberId} />
                  <input type="hidden" name="id" value={r.id} />
                </ActionForm>
              </Td>
            </tr>
          ))}
        </Table>
      ) : null}
      <ActionForm action={addEmploymentChange} submitLabel="雇用区分を記録" submitVariant="secondary" className="flex-wrap">
        <input type="hidden" name="memberId" value={memberId} />
        <Select label="雇用区分" id={`employment-category-${memberId}`} name="category" required defaultValue={current === "employee" ? "part_time" : "employee"} options={OPTIONS} />
        <Input label="適用日" id={`employment-effectiveOn-${memberId}`} name="effectiveOn" type="date" required defaultValue={today} />
        <Input label="メモ（任意）" id={`employment-note-${memberId}`} name="note" maxLength={200} />
      </ActionForm>
    </div>
  );
}
