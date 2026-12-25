"use client";
/**
 * 手順 1 行（今週やること・案件のページ）。チェックで完了・未完了、開くと担当者・期日・メモ・入力する値を直せる。
 * どの操作も Server Action（app/onoff/cases/actions.ts）に id を FormData で渡す。
 */
import Link from "next/link";
import { useState, useTransition } from "react";
import { ActionForm, Button, Input, Select, Textarea } from "@/components/ui";
import type { HrTaskStatus } from "@/db/schema";
import { hubPrimaryDefault } from "@/lib/onoff/cases";
import { STAFF_PAY_BASES, STAFF_PAY_BASIS_LABEL } from "@/lib/master-labels";
import type { HubOptions } from "@/lib/onoff/task-queries";
import type { TaskView } from "@/lib/onoff/task-view";
import { deleteAdhocTask, resetTaskDue, setTaskStatus, updateCaseInputs, updateTask } from "../cases/actions";
import { archiveHubMember, registerHubMember } from "../cases/hub-actions";
import type { ActionResult } from "../_lib/guard";

type Run = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

export function TaskRow({
  t,
  members,
  showCase = false,
  hubOptions,
}: {
  t: TaskView;
  members: { id: number; name: string }[];
  showCase?: boolean;
  /** 職制ハブの手順があるときだけ（登録の選択肢）。 */
  hubOptions?: HubOptions;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const done = t.status === "DONE";
  const na = t.status === "NA";
  const run = (action: Run, fields: Record<string, string>) =>
    start(async () => {
      const fd = new FormData();
      for (const [k, x] of Object.entries(fields)) fd.set(k, x);
      const r = await action(null, fd);
      setError(r && !r.ok ? r.error : null);
    });
  const setStatus = (status: HrTaskStatus) => run(setTaskStatus, { id: String(t.id), status });
  // 今の担当者が候補にいない（印を外した人など）ときも選べるように残す
  const options = [
    ...members.map((m) => ({ value: m.id, label: m.name })),
    ...(t.assigneeId !== null && !members.some((m) => m.id === t.assigneeId) ? [{ value: t.assigneeId, label: t.assigneeName ?? "（不明）" }] : []),
  ];

  return (
    <li
      className={`rounded-[var(--r)] bg-surface ${na ? "opacity-60" : ""}`}
      data-status={t.status}
      data-overdue={t.overdue || undefined}
      aria-busy={pending || undefined}
    >
      <div className="flex items-start gap-3 px-4 py-3">
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0"
          aria-label={`${t.title}を完了にする`}
          checked={done}
          disabled={na || pending}
          onChange={(e) => setStatus(e.target.checked ? "DONE" : "TODO")}
        />
        <button type="button" className="flex min-w-0 flex-1 flex-col gap-1 text-left" onClick={() => setOpen((x) => !x)} aria-expanded={open}>
          <span className={`font-medium ${done ? "text-muted line-through" : ""}`}>{t.title}</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            {showCase ? (
              <>
                <span className={`badge ${t.caseRef.kind === "JOIN" ? "badge-info" : "badge-warning"}`}>{t.caseRef.kind === "JOIN" ? "入社" : "退職"}</span>
                <span className="font-medium text-text">{t.caseRef.name}</span>
              </>
            ) : t.category ? (
              <span>{t.category}</span>
            ) : null}
            <span className="badge badge-muted">{t.teamName}</span>
            <span>{t.assigneeName ?? "担当者未定"}</span>
            {t.input ? <span className={t.input.value ? "" : "font-medium text-error"}>{t.input.label}：{t.input.value ? "入力済み" : "未入力"}</span> : null}
            {t.hub ? (
              <span className={t.hub.member ? "" : "font-medium text-error"}>
                職制ハブ：{t.hub.member ? (t.hub.member.archived ? "アーカイブ済み" : "登録済み") : "未登録"}
              </span>
            ) : null}
            {t.note ? <span title={t.note}>メモあり</span> : null}
          </span>
        </button>
        <span className={`shrink-0 text-sm tabular-nums ${t.overdue ? "font-semibold text-error" : ""}`} title={t.dueOverridden ? "手で変更した期日" : undefined}>
          {na ? "対象外" : (t.due ?? "期日なし")}
          {t.dueOverridden && !na ? "＊" : ""}
        </span>
      </div>
      {error ? <p className="px-4 pb-3 text-xs text-error">{error}</p> : null}

      {open ? (
        <div className="flex flex-col gap-4 px-4 pb-4 pl-11">
          {showCase ? (
            <p className="text-sm">
              <Link href={`/onoff/cases/${t.caseRef.id}`}>
                {t.caseRef.name}（{t.caseRef.base}）の手続きを開く
              </Link>
            </p>
          ) : null}
          {t.doneCondition ? <p className="text-sm text-muted">完了の条件：{t.doneCondition}</p> : null}
          {t.doneInfo ? <p className="text-sm text-muted">{t.doneInfo}</p> : null}

          {t.hub ? <HubPanel t={t} hub={t.hub} options={hubOptions} /> : null}

          {t.input ? (
            <ActionForm action={updateCaseInputs} submitLabel="保存" className="flex-col !items-stretch [&>button]:self-start">
              <input type="hidden" name="id" value={t.caseRef.id} />
              {t.input.key === "email" ? (
                <Textarea label={t.input.label} name="email" defaultValue={t.input.value} placeholder="名刺に載せるアドレス（複数なら改行）" id={`input-${t.id}`} />
              ) : (
                <Input label={t.input.label} name={t.input.key} defaultValue={t.input.value} id={`input-${t.id}`} />
              )}
            </ActionForm>
          ) : null}

          <ActionForm action={updateTask} submitLabel="保存" className="flex-col !items-stretch [&>button]:self-start">
            <input type="hidden" name="id" value={t.id} />
            <div className="grid grid-cols-2 gap-4">
              <Select
                label="担当者"
                id={`assignee-${t.id}`}
                name="assigneeId"
                defaultValue={t.assigneeId ?? ""}
                options={[{ value: "", label: `未定（${t.teamName}の誰か）` }, ...options]}
              />
              <Input label="期日" id={`due-${t.id}`} name="dueDate" type="date" defaultValue={t.dueIso} />
            </div>
            <Textarea label="メモ" id={`note-${t.id}`} name="note" defaultValue={t.note ?? ""} />
          </ActionForm>

          <div className="flex flex-wrap gap-2">
            {na ? (
              <Button size="sm" disabled={pending} onClick={() => setStatus("TODO")}>
                未着手に戻す
              </Button>
            ) : (
              <Button size="sm" disabled={pending} onClick={() => setStatus("NA")}>
                この人は対象外にする
              </Button>
            )}
            {t.dueOverridden && !t.adhoc ? (
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(resetTaskDue, { id: String(t.id) })}>
                期日を自動計算に戻す
              </Button>
            ) : null}
            {t.adhoc ? (
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => window.confirm("この手順を削除しますか？") && run(deleteAdhocTask, { id: String(t.id) })}>
                削除
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

function MemberLink({ m }: { m: { name: string; handle: string | null; archived: boolean } }) {
  return m.handle && !m.archived ? <Link href={`/${m.handle}`}>{m.name}</Link> : <span>{m.name}</span>;
}

/** 職制ハブの手順：登録（入社）・アーカイブ（退職）。 */
function HubPanel({ t, hub, options }: { t: TaskView; hub: NonNullable<TaskView["hub"]>; options?: HubOptions }) {
  const m = hub.member;
  if (hub.key === "hubMember") {
    if (m) {
      return (
        <p className="text-sm">
          職制ハブのメンバー：<MemberLink m={m} />
          {m.archived ? "（アーカイブ済み）" : ""}。チェックを入れて完了にしてください。
        </p>
      );
    }
    return (
      <ActionForm action={registerHubMember} submitLabel="職制ハブに登録する" submitVariant="primary" className="flex-col !items-stretch gap-4 rounded-[var(--r)] bg-bg p-4 [&>button]:self-start">
        <input type="hidden" name="id" value={t.id} />
        <p className="text-sm">職制ハブのメンバーを作り、この人にひも付けます。役割はメンバーです（役割・管理者・タレントは管理画面で）。</p>
        <div className="grid grid-cols-2 gap-4">
          <Input label="名前 *" id={`hub-name-${t.id}`} name="name" required maxLength={40} defaultValue={hub.prefill.name} />
          <Input label="メール *" id={`hub-email-${t.id}`} name="email" type="email" required maxLength={200} defaultValue={hub.prefill.email} hint="会社のアドレス。@ より前が人のページの URL になります" />
          <Input label="入社日" id={`hub-hire-${t.id}`} name="hireDate" type="date" defaultValue={hub.prefill.joinDate} />
          <Select
            label="主な職制 *"
            id={`hub-shokusei-${t.id}`}
            name="primaryShokuseiId"
            required
            defaultValue={hubPrimaryDefault(hub.prefill.shokuseiId, options?.shokusei ?? [])}
            options={[{ value: "", label: "選んでください", disabled: true }, ...(options?.shokusei ?? []).map((s) => ({ value: s.id, label: s.name }))]}
          />
          <Select label="上長" id={`hub-lead-${t.id}`} name="leadMemberId" defaultValue="" options={[{ value: "", label: "なし" }, ...(options?.leads ?? []).map((x) => ({ value: x.id, label: x.name }))]} />
          {/* 社員以外（アルバイト・派遣・業務委託）は時給か月額。主な職制の PL の社員以外の人件費に自動で入る */}
          {hub.category !== null && hub.category !== "employee" ? (
            <>
              <Select
                label="数え方 *"
                id={`hub-pay-basis-${t.id}`}
                name="payBasis"
                required
                defaultValue={hub.category === "contractor" ? "monthly" : "hourly"}
                options={STAFF_PAY_BASES.map((b) => ({ value: b, label: STAFF_PAY_BASIS_LABEL[b] }))}
              />
              <Input label="金額（円） *" id={`hub-pay-amount-${t.id}`} name="payAmount" type="number" min={1} step={1} required hint="主な職制の PL の社員以外の人件費に入ります（時給は承認済みのログの時間 × 時給）" />
            </>
          ) : null}
        </div>
      </ActionForm>
    );
  }
  if (!m) return <p className="text-sm text-muted">職制ハブにひも付いたメンバーはいません。不要なら対象外にしてください。</p>;
  if (m.archived) return <p className="text-sm">職制ハブのメンバー {m.name} さんはアーカイブ済みです。</p>;
  return (
    <ActionForm action={archiveHubMember} submitLabel="職制ハブのメンバーをアーカイブする" submitVariant="danger" confirmMessage={`${m.name} さんを職制ハブでアーカイブしますか？（ログインできなくなり、一覧から外れます）`}>
      <input type="hidden" name="id" value={t.id} />
      <span className="text-sm">
        職制ハブのメンバー：<MemberLink m={m} />
      </span>
    </ActionForm>
  );
}
