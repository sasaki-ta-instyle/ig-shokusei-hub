"use client";
/** 台帳の対象メンバーを選ぶ（選択肢はサーバが権限で絞ったものだけ）。 */
import { useRouter } from "next/navigation";

export function MemberPicker({
  periodId,
  value,
  options,
}: {
  periodId: number;
  value: number;
  options: { id: number; name: string }[];
}) {
  const router = useRouter();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted">対象メンバー</span>
      <select
        className="select w-56"
        value={value}
        onChange={(e) => router.push(`/ledger?period=${periodId}&member=${e.target.value}`)}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}
