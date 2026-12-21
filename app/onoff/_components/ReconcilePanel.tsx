"use client";
/** 管理画面から書き出した利用者 CSV と台帳を比べ、差分をその場で直す。 */
import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { addAccountsFromReconcile, reconcileServiceCsv, setReconcileStatus, type ReconcileResult } from "../services/actions";

export function ReconcilePanel({ serviceId }: { serviceId: number }) {
  const [state, action, pending] = useActionState<ReconcileResult, FormData>(reconcileServiceCsv, null);
  const [busy, start] = useTransition();
  const [done, setDone] = useState<{ ok: boolean; text: string } | null>(null);
  const result = state && !("error" in state) ? state : null;

  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex items-center gap-2" onSubmit={() => setDone(null)}>
        <input type="hidden" name="serviceId" value={serviceId} />
        <input type="file" name="file" accept=".csv,text/csv" className="input max-w-[360px]" required aria-label="管理画面の CSV" />
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "比べています…" : "台帳と比べる"}
        </Button>
      </form>
      {state && "error" in state ? <p className="notice notice-error">{state.error}</p> : null}
      {done ? <p className={`notice ${done.ok ? "notice-success" : "notice-error"}`}>{done.text}</p> : null}
      {result ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm">
            一致 {result.matched} 件 / 台帳にだけある {result.onlyLedger.length} 件 / 管理画面にだけある {result.onlyCsv.length} 件
          </p>

          {result.onlyLedger.length > 0 ? (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-4">
                <strong>台帳にだけある（管理画面では消えている）</strong>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    start(async () => {
                      const r = await setReconcileStatus(
                        result.onlyLedger.map((a) => a.id),
                        "DELETED",
                      );
                      setDone(
                        r?.ok
                          ? { ok: true, text: `${result.onlyLedger.length} 件を削除済みにしました。もう一度比べると反映を確認できます` }
                          : { ok: false, text: r && !r.ok ? r.error : "保存できませんでした" },
                      );
                    })
                  }
                >
                  すべて削除済みにする
                </Button>
              </div>
              <ul className="flex flex-col gap-1 text-sm">
                {result.onlyLedger.map((a) => (
                  <li key={a.id}>
                    {a.name}　<span className="text-muted">{a.loginId}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {result.onlyCsv.length > 0 ? (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-4">
                <strong>管理画面にだけある（台帳に無い）</strong>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    start(async () => {
                      const r = await addAccountsFromReconcile(
                        serviceId,
                        result.onlyCsv.map((x) => ({ email: x.email, name: x.personName ?? x.name, personId: x.personId })),
                      );
                      setDone(
                        r?.ok
                          ? { ok: true, text: `${result.onlyCsv.length} 件を台帳に追加しました` }
                          : { ok: false, text: r && !r.ok ? r.error : "保存できませんでした" },
                      );
                    })
                  }
                >
                  すべて台帳に追加する
                </Button>
              </div>
              <ul className="flex flex-col gap-1 text-sm">
                {result.onlyCsv.map((x) => (
                  <li key={x.email}>
                    {x.email}　<span className="text-muted">{x.personName ? `社員：${x.personName}` : x.name || "社員に紐づかない"}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
