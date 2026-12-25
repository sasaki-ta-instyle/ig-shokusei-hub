"use client";
/**
 * 社員以外（アルバイト・派遣・業務委託）の人の時給・月額の今の値・履歴・記録・取り消し。入退社の社員ページで、雇用区分の下に出す。
 * 主な職制の PL の社員以外の人件費に自動で入る（lib/pl/staff-pay.ts：時給 × 承認済みのログの時間、月額は毎月）。
 * 今の値（current）はサーバで出して渡す（lib/pl/staff-pay.ts の staffPayOn）。権限は保存側（app/admin/staff-pay-actions.ts）で確かめる。
 */
import { ActionForm, Input, Select, Table, Td, Th } from "@/components/ui";
import type { StaffPayBasis } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { STAFF_PAY_BASES, STAFF_PAY_BASIS_LABEL } from "@/lib/master-labels";
import { addStaffPay, deleteStaffPay } from "../staff-pay-actions";

export type StaffPayRowView = { id: number; effectiveOn: string; basis: StaffPayBasis; amount: number; note: string | null };

const BASIS_OPTIONS = STAFF_PAY_BASES.map((b) => ({ value: b, label: STAFF_PAY_BASIS_LABEL[b] }));
const yen = (n: number) => `${n.toLocaleString("ja-JP")} 円`;

export function staffPayText(p: { basis: StaffPayBasis; amount: number }): string {
  return p.amount === 0 ? "なし（0 円）" : `${STAFF_PAY_BASIS_LABEL[p.basis]} ${yen(p.amount)}`;
}

export function StaffPayEditor({
  memberId,
  rows,
  current,
  defaultEffectiveOn,
}: {
  memberId: number;
  rows: readonly StaffPayRowView[];
  current: { basis: StaffPayBasis; amount: number } | null;
  /** 適用日の初期値（まだ行が無ければ社員以外になった日、あれば今日。呼ぶ側で決める）。 */
  defaultEffectiveOn: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">今の時給・月額：{current ? staffPayText(current) : <span className="text-error">未登録</span>}</p>
      <p className="text-xs text-muted">
        社員以外の期間は、主な職制の PL の「社員以外の人件費」に自動で入ります。時給は承認済みのログの時間 × 時給、月額は毎月その額です。やめるときは 0 円の行を足します。
      </p>
      {rows.length > 0 ? (
        <Table
          dense
          head={
            <tr>
              <Th className="whitespace-nowrap">適用日</Th>
              <Th>時給・月額・メモ</Th>
              <Th className="w-px" />
            </tr>
          }
        >
          {rows.map((r) => (
            <tr key={r.id}>
              <Td className="tabular-nums whitespace-nowrap">{formatDate(r.effectiveOn, { withYear: true })}</Td>
              <Td>
                {staffPayText(r)}
                {r.note ? <span className="block text-xs text-muted">{r.note}</span> : null}
              </Td>
              <Td className="w-px">
                <ActionForm action={deleteStaffPay} submitLabel="消す" submitVariant="secondary" confirmMessage="この時給・月額の行を消します。よろしいですか？">
                  <input type="hidden" name="memberId" value={memberId} />
                  <input type="hidden" name="id" value={r.id} />
                </ActionForm>
              </Td>
            </tr>
          ))}
        </Table>
      ) : null}
      <ActionForm action={addStaffPay} submitLabel="時給・月額を記録" submitVariant="secondary" className="flex-wrap">
        <input type="hidden" name="memberId" value={memberId} />
        <Select label="数え方" id={`staff-pay-basis-${memberId}`} name="payBasis" required defaultValue={current?.basis ?? "hourly"} options={BASIS_OPTIONS} />
        <Input label="金額（円）" id={`staff-pay-amount-${memberId}`} name="payAmount" type="number" min={0} step={1} required />
        <Input label="適用日" id={`staff-pay-effectiveOn-${memberId}`} name="effectiveOn" type="date" required defaultValue={defaultEffectiveOn} />
        <Input label="メモ（任意）" id={`staff-pay-note-${memberId}`} name="note" maxLength={200} />
      </ActionForm>
    </div>
  );
}
