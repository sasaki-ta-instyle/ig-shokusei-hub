"use client";
/**
 * 議事録：プロパティ（タイトル・日時・参加者）＋本文（BlockNote・自動保存）＋「決定事項をタスクにする」。
 * 決定事項：本文で選んだ行（選んでいなければ未完了のチェックリスト）を候補に出し、選んだものをこのプロジェクトのタスクにする。
 * 候補が無いときのために「タスクとして追加」の入力欄も置く。保存はすべて API 側で assertCan（project.editContent）。
 */
import { useCallback, useRef, useState } from "react";
import { ListChecks, Plus } from "@phosphor-icons/react";
import { Badge, Button, IconPicker, Modal } from "@/components/ui";
import type { ItemIconKey } from "@/lib/item-icons";
import { BlockEditor, type EditorApi } from "./BlockEditor";
import { send } from "./send";
import { SaverMessage, useSaver } from "./useSaver";
import { DATE_INPUT_MAX } from "@/lib/dates";

type Opt = { id: number; name: string };

export function MeetingEditor({
  meetingId,
  title,
  heldAtLocal,
  attendeeIds,
  body,
  members,
  canEdit,
}: {
  meetingId: number;
  title: string;
  /** 'YYYY-MM-DDTHH:mm'（日本時間）。 */
  heldAtLocal: string;
  attendeeIds: number[];
  body: unknown;
  members: Opt[];
  canEdit: boolean;
}) {
  const { status, run, busy } = useSaver();
  const api = useRef<EditorApi | null>(null);
  const [candidates, setCandidates] = useState<{ text: string; checked: boolean; icon: ItemIconKey | null; assignee: string; due: string }[] | null>(null);
  const [source, setSource] = useState<"selection" | "checklist">("checklist");
  const [quick, setQuick] = useState("");
  const [quickIcon, setQuickIcon] = useState<ItemIconKey | null>(null);

  const save = useCallback((doc: unknown[]) => send("PATCH", `/api/meetings/${meetingId}`, { body: doc }), [meetingId]);
  const onReady = useCallback((a: EditorApi) => {
    api.current = a;
  }, []);

  const createTasks = async (items: { title: string; icon: ItemIconKey | null; assigneeMemberId: number | null; dueDate: string | null }[]) =>
    run("POST", `/api/meetings/${meetingId}/tasks`, { tasks: items }, `${items.length} 件のタスクを作りました`);

  return (
    <div className="flex flex-col gap-6">
      <section className="card" aria-label="議事録のプロパティ">
        <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
          <label>
            <span className="field-label">タイトル</span>
            {canEdit ? (
              <input
                key={title}
                className="input"
                defaultValue={title}
                onBlur={(e) => {
                  if (e.target.value.trim() && e.target.value !== title) void run("PATCH", `/api/meetings/${meetingId}`, { title: e.target.value });
                }}
              />
            ) : (
              <div>{title}</div>
            )}
          </label>
          <label>
            <span className="field-label">日時</span>
            {canEdit ? (
              <input
                key={heldAtLocal}
                type="datetime-local"
                className="input"
                defaultValue={heldAtLocal}
                onBlur={(e) => {
                  if (e.target.value && e.target.value !== heldAtLocal) void run("PATCH", `/api/meetings/${meetingId}`, { heldAt: e.target.value });
                }}
              />
            ) : (
              <div className="num text-left">{heldAtLocal.replace("T", " ")}</div>
            )}
          </label>
        </div>
        <div className="mt-4">
          <span className="field-label">参加者</span>
          <div className="flex flex-wrap gap-2">
            {canEdit
              ? members.map((m) => (
                  <label key={m.id} className="hub-chip">
                    <input
                      type="checkbox"
                      checked={attendeeIds.includes(m.id)}
                      onChange={(e) =>
                        void run("PATCH", `/api/meetings/${meetingId}`, {
                          attendeeIds: e.target.checked ? [...attendeeIds, m.id] : attendeeIds.filter((x) => x !== m.id),
                        })
                      }
                    />
                    {m.name}
                  </label>
                ))
              : members.filter((m) => attendeeIds.includes(m.id)).map((m) => <Badge key={m.id}>{m.name}</Badge>)}
          </div>
        </div>
        <div className="mt-2 flex min-h-5 justify-end">
          <SaverMessage status={status} />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3>本文</h3>
          {canEdit ? (
            <Button
              size="sm"
              icon={<ListChecks size={16} />}
              onClick={() => {
                const c = api.current?.candidates() ?? [];
                setSource(c[0]?.source ?? "checklist");
                setCandidates(c.map((x) => ({ text: x.text, checked: true, icon: null, assignee: "", due: "" })));
              }}
            >
              決定事項をタスクにする
            </Button>
          ) : null}
        </div>
        <BlockEditor initialContent={body} editable={canEdit} save={save} onReady={onReady} />
      </section>

      {canEdit ? (
        <form
          className="card flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!quick.trim()) return;
            void createTasks([{ title: quick.trim(), icon: quickIcon, assigneeMemberId: null, dueDate: null }]).then((r) => {
              if (r.ok) {
                setQuick("");
                setQuickIcon(null);
              }
            });
          }}
        >
          <div className="min-w-64 flex-1">
            <label className="field-label" htmlFor={`meeting-${meetingId}-quick`}>
              タスクとして追加（このプロジェクトのタスク表に入ります）
            </label>
            <div className="flex items-center gap-2">
              <IconPicker icon={quickIcon} label="タスクのアイコン" onChange={setQuickIcon} />
              <input id={`meeting-${meetingId}-quick`} className="input flex-1" value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="例：LP の構成案を 12/20 までに出す" />
            </div>
          </div>
          <Button type="submit" size="sm" icon={<Plus size={16} />} disabled={busy || !quick.trim()}>
            追加
          </Button>
        </form>
      ) : null}

      <Modal open={candidates !== null} onClose={() => setCandidates(null)} title="決定事項をタスクにする">
        {candidates && candidates.length === 0 ? (
          <p className="text-sm">
            本文で行を選ぶか、チェックリスト（「/」→ チェックリスト）で決定事項を書いてから押してください。下の「タスクとして追加」からも入れられます。
          </p>
        ) : candidates ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const items = candidates
                .filter((c) => c.checked && c.text.trim())
                .map((c) => ({ title: c.text.trim().slice(0, 200), icon: c.icon, assigneeMemberId: c.assignee ? Number(c.assignee) : null, dueDate: c.due || null }));
              if (items.length === 0) return;
              void createTasks(items).then((r) => {
                if (r.ok) setCandidates(null);
              });
            }}
          >
            <p className="text-xs text-muted">{source === "selection" ? "本文で選んだ行" : "本文の未完了のチェックリスト"}から作ります。</p>
            <ul className="flex flex-col gap-2">
              {candidates.map((c, i) => (
                <li key={i} className="hub-candidate">
                  <input
                    type="checkbox"
                    aria-label="タスクにする"
                    checked={c.checked}
                    onChange={(e) => setCandidates(candidates.map((x, j) => (j === i ? { ...x, checked: e.target.checked } : x)))}
                  />
                  <IconPicker
                    icon={c.icon}
                    label="タスクのアイコン"
                    onChange={(icon) => setCandidates(candidates.map((x, j) => (j === i ? { ...x, icon } : x)))}
                  />
                  <input
                    className="input"
                    aria-label="タイトル"
                    value={c.text}
                    onChange={(e) => setCandidates(candidates.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                  />
                  <select
                    className="select w-28"
                    aria-label="担当"
                    value={c.assignee}
                    onChange={(e) => setCandidates(candidates.map((x, j) => (j === i ? { ...x, assignee: e.target.value } : x)))}
                  >
                    <option value="">担当 —</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input w-36"
                    type="date" max={DATE_INPUT_MAX}
                    aria-label="締め切り"
                    value={c.due}
                    onChange={(e) => setCandidates(candidates.map((x, j) => (j === i ? { ...x, due: e.target.value } : x)))}
                  />
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-3">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                選んだ {candidates.filter((c) => c.checked).length} 件をタスクにする
              </button>
              <SaverMessage status={status} />
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
