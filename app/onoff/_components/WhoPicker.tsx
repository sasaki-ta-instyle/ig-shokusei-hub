"use client";
/** 今週やることを担当者で絞る（選ぶと ?who=member-<id> に移る）。 */
import { useRouter } from "next/navigation";

export function WhoPicker({ members, current }: { members: { id: number; name: string }[]; current: number | null }) {
  const router = useRouter();
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted">担当者で絞る</span>
      <select
        className="select w-48"
        value={current ?? ""}
        onChange={(e) => router.push(e.target.value ? `/onoff?who=member-${e.target.value}` : "/onoff")}
        aria-label="担当者で絞る"
      >
        <option value="">—</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    </label>
  );
}
