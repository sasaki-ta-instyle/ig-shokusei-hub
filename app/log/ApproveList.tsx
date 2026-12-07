"use client";
/**
 * 承認待ちの一覧と一括承認。チェックした行だけを approveLogs に送る（サーバで 1 行ずつ権限を再判定）。
 */
import { startTransition, useActionState, useState } from "react";
import { CheckCircle } from "@phosphor-icons/react";
import { approveLogs } from "./actions";

export type PendingRow = {
  id: number;
  weekLabel: string;
  memberName: string;
  shokuseiName: string;
  where: string;
  hoursLabel: string;
  description: string;
  deliverable: { kind: "url"; url: string } | { kind: "reason"; reason: string } | { kind: "none" };
  resultNote: string | null;
};

export function ApproveList({ rows, totalLabel }: { rows: PendingRow[]; totalLabel: string }) {
  const [checked, setChecked] = useState<Set<number>>(() => new Set(rows.map((r) => r.id)));
  const [state, action, pending] = useActionState(approveLogs, null);
  const all = checked.size === rows.length;

  const submit = (ids: number[]) => {
    const fd = new FormData();
    ids.forEach((id) => fd.append("ids", String(id)));
    startTransition(() => action(fd));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="w-10">
                <input
                  type="checkbox"
                  aria-label="すべて選ぶ"
                  checked={all}
                  onChange={() => setChecked(all ? new Set() : new Set(rows.map((r) => r.id)))}
                />
              </th>
              <th>週</th>
              <th>メンバー</th>
              <th>職制</th>
              <th>会社 / 仕事 / タスク</th>
              <th className="num">時間</th>
              <th>やったこと</th>
              <th>成果物</th>
              <th>結果</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${r.memberName} ${r.description} を選ぶ`}
                    checked={checked.has(r.id)}
                    onChange={() =>
                      setChecked((s) => {
                        const n = new Set(s);
                        if (n.has(r.id)) n.delete(r.id);
                        else n.add(r.id);
                        return n;
                      })
                    }
                  />
                </td>
                <td className="whitespace-nowrap">{r.weekLabel}</td>
                <td className="whitespace-nowrap">{r.memberName}</td>
                <td className="whitespace-nowrap">{r.shokuseiName}</td>
                <td className="text-xs">{r.where}</td>
                <td className="num">{r.hoursLabel}</td>
                <td>{r.description}</td>
                <td className="text-xs">
                  {r.deliverable.kind === "url" ? (
                    <a href={r.deliverable.url} target="_blank" rel="noopener noreferrer" className="break-all">
                      リンク
                    </a>
                  ) : r.deliverable.kind === "reason" ? (
                    <span className="text-muted">なし：{r.deliverable.reason}</span>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="text-xs">{r.resultNote ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={pending || checked.size === 0}
          onClick={() => submit([...checked])}
        >
          <CheckCircle size={16} />
          {pending ? "承認中…" : `選んだ ${checked.size} 行を承認`}
        </button>
        <span className="text-xs text-muted">承認待ち 合計 {totalLabel}</span>
        {state ? (
          <span role="status" className={`text-xs ${state.ok ? "text-[var(--color-badge-success-fg)]" : "text-error"}`}>
            {state.ok ? state.message : state.error}
          </span>
        ) : null}
      </div>
    </div>
  );
}
