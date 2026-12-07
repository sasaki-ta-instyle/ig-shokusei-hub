"use client";
/**
 * プロジェクトのタスク表。行追加・インライン編集（変更したら即保存）・並べ替え（@dnd-kit/sortable）。
 * 「他の職制に頼む」：受け手職制・担当（受け手職制のメンバー）・合意金額（見込み時間 × 受け手の単価を初期値に提案）
 * 「検収」：依頼元職制の権限者（task.accept）。保存はすべて API 側で assertCan を通す。
 * 実績時間・コストはサーバで集計済みの値（承認済み／未承認を分けて表示）。
 */
import { useState, type ReactNode } from "react";
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CheckCircle, DotsSixVertical, Handshake, Plus, Trash } from "@phosphor-icons/react";
import { Badge, Button, Modal } from "@/components/ui";
import { cost } from "@/lib/pl/cost";
import { formatDate, formatHours, formatMan, formatNumber, formatYen } from "@/lib/format";
import { JUDGEMENTS, JUDGEMENT_LABEL, TASK_STATUS, TASK_STATUSES, isTaskClosed } from "@/lib/status";
import type { Judgement, TaskStatus } from "@/db/schema";
import { SaverMessage, useSaver } from "./useSaver";

export type TaskActual = {
  approvedHours: number;
  pendingHours: number;
  approvedCost: number;
  pendingCost: number;
  missingRate: boolean;
};

export type TaskRowData = {
  id: number;
  title: string;
  assigneeMemberId: number | null;
  startDate: string | null;
  dueDate: string | null;
  status: TaskStatus;
  kpi: string | null;
  estimatedHours: string | null;
  judgement: Judgement | null;
  judgementReason: string | null;
  receiverShokuseiId: number | null;
  orderAmount: number | null;
  acceptedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  actual: TaskActual;
};

export type MemberOpt = { id: number; name: string; shokuseiIds: number[] };
type Opt = { id: number; name: string };

export function TaskTable({
  projectId,
  tasks,
  members,
  receivers,
  currentRates,
  totals,
  canEdit,
  canAccept,
  today,
}: {
  projectId: number;
  tasks: TaskRowData[];
  /** 表の合計（サーバで lib/pl の式で集計済み）。 */
  totals: { estimatedHours: number; actual: TaskActual };
  members: MemberOpt[];
  /** 依頼先に選べる職制（このプロジェクトの職制以外）。 */
  receivers: Opt[];
  /** 今の期の社内時間単価（職制 id → 円）。合意金額の提案に使う。 */
  currentRates: Record<number, number>;
  canEdit: boolean;
  canAccept: boolean;
  today: string;
}) {
  const { status, run, busy, setStatus } = useSaver();
  const [order, setOrder] = useState<number[]>(() => tasks.map((t) => t.id));
  const [newTitle, setNewTitle] = useState("");
  const [ordering, setOrdering] = useState<TaskRowData | null>(null);

  // 再取得で新しいタスクが来たら並び順を合わせ直す
  const [prevTasks, setPrevTasks] = useState(tasks);
  if (prevTasks !== tasks) {
    setPrevTasks(tasks);
    setOrder(tasks.map((t) => t.id));
  }

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const rows = order.map((id) => byId.get(id)).filter((t): t is TaskRowData => t !== undefined);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const receiverName = (id: number | null) => receivers.find((r) => r.id === id)?.name ?? "—";

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const next = arrayMove(order, order.indexOf(Number(active.id)), order.indexOf(Number(over.id)));
    setOrder(next);
    void run("POST", `/api/projects/${projectId}/tasks/reorder`, { ids: next }, "並び順を保存しました").then((r) => {
      if (!r.ok) setOrder(tasks.map((t) => t.id));
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-5 items-center justify-between gap-4">
        <span className="text-xs text-muted">
          実績はログの時間（承認済み）。未承認の分は下段に小さく出します。コスト = 時間 × ログを書いた職制の単価
        </span>
        <SaverMessage status={status} />
      </div>
      <div className="table-wrap">
        <DndContext id={`task-table-${projectId}`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <table className="table table-dense hub-task-table">
            <thead>
              <tr>
                <th aria-label="並べ替え" />
                <th>タイトル</th>
                <th>担当</th>
                <th>開始 → 締め切り</th>
                <th>状態</th>
                <th>KPI</th>
                <th className="num">見込み</th>
                <th className="num">実績</th>
                <th className="num">コスト</th>
                <th>判定と理由</th>
                <th>他職制への依頼</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              <SortableContext items={order} strategy={verticalListSortingStrategy}>
                {rows.map((t) => (
                  <SortableRow key={t.id} id={t.id} disabled={!canEdit}>
                    {(handle) => (
                      <>
                        <td className="w-6">{canEdit ? handle : null}</td>
                        <td className="min-w-48">
                          {canEdit ? (
                            <input
                              key={`${t.id}-${t.updatedAt}`}
                              aria-label="タイトル"
                              className="input"
                              defaultValue={t.title}
                              onBlur={(e) => {
                                if (e.target.value.trim() && e.target.value !== t.title) void run("PATCH", `/api/tasks/${t.id}`, { title: e.target.value });
                              }}
                            />
                          ) : (
                            t.title
                          )}
                        </td>
                        <td>
                          {canEdit ? (
                            <select
                              aria-label="担当"
                              className="select min-w-24"
                              value={t.assigneeMemberId ?? ""}
                              onChange={(e) => void run("PATCH", `/api/tasks/${t.id}`, { assigneeMemberId: e.target.value ? Number(e.target.value) : null })}
                            >
                              <option value="">—</option>
                              {members
                                .filter((m) => t.receiverShokuseiId === null || m.shokuseiIds.includes(t.receiverShokuseiId))
                                .map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                            </select>
                          ) : (
                            (members.find((m) => m.id === t.assigneeMemberId)?.name ?? "—")
                          )}
                        </td>
                        <td className={`hub-dates ${!isTaskClosed(t.status) && t.dueDate && t.dueDate < today ? "hub-overdue" : ""}`}>
                          <DateCell canEdit={canEdit} value={t.startDate} label="開始日" onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { startDate: v })} />
                          <DateCell canEdit={canEdit} value={t.dueDate} label="締め切り" onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { dueDate: v })} />
                          {t.completedAt ? <div className="text-xs text-muted">完了 {formatDate(t.completedAt)}</div> : null}
                        </td>
                        <td>
                          {canEdit ? (
                            <select
                              aria-label="状態"
                              className="select min-w-24"
                              value={t.status}
                              onChange={(e) => void run("PATCH", `/api/tasks/${t.id}`, { status: e.target.value })}
                            >
                              {TASK_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {TASK_STATUS[s].label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <Badge tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</Badge>
                          )}
                        </td>
                        <td className="min-w-36">
                          <TextCell canEdit={canEdit} value={t.kpi} label="KPI" k={`${t.id}-${t.updatedAt}`} onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { kpi: v })} />
                        </td>
                        <td className="num">
                          {canEdit ? (
                            <input
                              key={`${t.id}-${t.updatedAt}`}
                              aria-label="見込み時間"
                              className="input w-20 text-right"
                              type="number"
                              min={0}
                              step={0.5}
                              defaultValue={t.estimatedHours ? Number(t.estimatedHours) : ""}
                              onBlur={(e) => {
                                const cur = t.estimatedHours ? String(Number(t.estimatedHours)) : "";
                                if (e.target.value !== cur) void run("PATCH", `/api/tasks/${t.id}`, { estimatedHours: e.target.value || null });
                              }}
                            />
                          ) : t.estimatedHours ? (
                            formatHours(Number(t.estimatedHours))
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="num">
                          {formatHours(t.actual.approvedHours)}
                          {t.actual.pendingHours > 0 ? <div className="text-xs text-muted">未承認 {formatHours(t.actual.pendingHours)}</div> : null}
                        </td>
                        <td className="num">
                          {formatMan(t.actual.approvedCost, 1)}
                          {t.actual.pendingCost > 0 ? <div className="text-xs text-muted">未承認 {formatMan(t.actual.pendingCost, 1)}</div> : null}
                          {t.actual.missingRate ? <div className="text-xs text-error">単価未登録あり</div> : null}
                        </td>
                        <td className="min-w-40">
                          {canEdit ? (
                            <div className="flex flex-col gap-1">
                              <select
                                aria-label="判定"
                                className="select"
                                value={t.judgement ?? ""}
                                onChange={(e) => void run("PATCH", `/api/tasks/${t.id}`, { judgement: e.target.value || null })}
                              >
                                <option value="">—</option>
                                {JUDGEMENTS.map((j) => (
                                  <option key={j} value={j}>
                                    {JUDGEMENT_LABEL[j]}
                                  </option>
                                ))}
                              </select>
                              <TextCell canEdit value={t.judgementReason} label="判定の理由" placeholder="理由" k={`${t.id}-${t.updatedAt}`} onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { judgementReason: v })} />
                            </div>
                          ) : (
                            <>
                              {t.judgement ? JUDGEMENT_LABEL[t.judgement] : "—"}
                              {t.judgementReason ? <div className="text-xs text-muted">{t.judgementReason}</div> : null}
                            </>
                          )}
                        </td>
                        <td className="min-w-40">
                          {t.receiverShokuseiId !== null ? (
                            <div className="flex flex-col gap-1">
                              <span className="inline-flex items-center gap-1">
                                <Handshake size={16} />
                                {receiverName(t.receiverShokuseiId)}
                                <span className="num text-xs text-muted">{t.orderAmount !== null ? formatYen(t.orderAmount) : "金額未定"}</span>
                              </span>
                              {t.acceptedAt ? (
                                <span className="inline-flex items-center gap-1 text-xs">
                                  <Badge tone="success">
                                    <CheckCircle size={16} /> 検収 {formatDate(t.acceptedAt)}
                                  </Badge>
                                  {canAccept ? (
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      disabled={busy}
                                      onClick={() => {
                                        if (window.confirm("検収を取り消しますか？（PL の社内売上・社内外注から外れます）")) void run("DELETE", `/api/tasks/${t.id}/accept`, undefined, "検収を取り消しました");
                                      }}
                                    >
                                      取消
                                    </button>
                                  ) : null}
                                </span>
                              ) : (
                                <span className="flex flex-wrap items-center gap-1">
                                  <Badge tone="warning">未検収</Badge>
                                  {canAccept ? (
                                    <button
                                      type="button"
                                      className="btn btn-primary btn-sm"
                                      disabled={busy || t.orderAmount === null}
                                      onClick={() => {
                                        if (window.confirm(`「${t.title}」を検収します（合意金額 ${formatYen(t.orderAmount ?? 0)} で支払いが確定します）`)) void run("POST", `/api/tasks/${t.id}/accept`, undefined, "検収しました");
                                      }}
                                    >
                                      検収
                                    </button>
                                  ) : null}
                                  {canEdit ? (
                                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOrdering(t)}>
                                      変更
                                    </button>
                                  ) : null}
                                </span>
                              )}
                            </div>
                          ) : canEdit ? (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOrdering(t)}>
                              <Handshake size={16} /> 他の職制に頼む
                            </button>
                          ) : (
                            <span className="text-muted">自職制</span>
                          )}
                        </td>
                        <td>
                          {canEdit && !t.acceptedAt ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              aria-label={`「${t.title}」を消す`}
                              onClick={() => {
                                if (window.confirm(`「${t.title}」を消しますか？`)) void run("DELETE", `/api/tasks/${t.id}`, undefined, "消しました");
                              }}
                            >
                              <Trash size={16} />
                            </button>
                          ) : null}
                        </td>
                      </>
                    )}
                  </SortableRow>
                ))}
              </SortableContext>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="text-muted">
                    タスクはまだありません
                  </td>
                </tr>
              ) : (
                <tr className="hub-total-row">
                  <td />
                  <td colSpan={5} className="text-xs text-muted">
                    合計（{rows.length} 件）
                  </td>
                  <td className="num">{formatHours(totals.estimatedHours)}</td>
                  <td className="num">
                    {formatHours(totals.actual.approvedHours)}
                    {totals.actual.pendingHours > 0 ? <div className="text-xs text-muted">未承認 {formatHours(totals.actual.pendingHours)}</div> : null}
                  </td>
                  <td className="num">
                    {formatMan(totals.actual.approvedCost, 1)}
                    {totals.actual.pendingCost > 0 ? <div className="text-xs text-muted">未承認 {formatMan(totals.actual.pendingCost, 1)}</div> : null}
                  </td>
                  <td colSpan={3} />
                </tr>
              )}
            </tbody>
          </table>
        </DndContext>
      </div>

      {canEdit ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const title = newTitle.trim();
            if (!title) return;
            void run("POST", `/api/projects/${projectId}/tasks`, { title }, "タスクを追加しました").then((r) => {
              if (r.ok) setNewTitle("");
            });
          }}
        >
          <input
            aria-label="新しいタスクのタイトル"
            className="input max-w-md"
            placeholder="タスクを追加（Enter）"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <Button type="submit" size="sm" icon={<Plus size={16} />} disabled={busy || !newTitle.trim()}>
            追加
          </Button>
        </form>
      ) : null}

      <Modal open={ordering !== null} onClose={() => setOrdering(null)} title="他の職制に頼む">
        {ordering ? (
          <OrderForm
            task={ordering}
            members={members}
            receivers={receivers}
            currentRates={currentRates}
            onDone={(text) => {
              setOrdering(null);
              setStatus({ ok: true, text });
            }}
          />
        ) : null}
      </Modal>
    </div>
  );
}

function SortableRow({ id, disabled, children }: { id: number; disabled: boolean; children: (handle: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const handle = (
    <button type="button" className="hub-drag-handle" aria-label="ドラッグで並べ替え" {...attributes} {...listeners}>
      <DotsSixVertical size={16} />
    </button>
  );
  return (
    <tr
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.6 : undefined }}
    >
      {children(handle)}
    </tr>
  );
}

function DateCell({
  canEdit,
  value,
  label,
  onSave,
}: {
  canEdit: boolean;
  value: string | null;
  label: string;
  onSave: (v: string | null) => Promise<unknown>;
}) {
  if (!canEdit) return <span className="num">{formatDate(value)}</span>;
  return (
    <input
      key={`${label}:${value ?? ""}`}
      aria-label={label}
      type="date"
      className="input w-36"
      defaultValue={value ?? ""}
      onChange={(e) => void onSave(e.target.value || null)}
    />
  );
}

function TextCell({
  canEdit,
  value,
  label,
  placeholder,
  k,
  onSave,
}: {
  canEdit: boolean;
  value: string | null;
  label: string;
  placeholder?: string;
  k: string;
  onSave: (v: string | null) => Promise<unknown>;
}) {
  if (!canEdit) return <span className="text-sm">{value || "—"}</span>;
  return (
    <input
      key={k}
      aria-label={label}
      className="input"
      placeholder={placeholder}
      defaultValue={value ?? ""}
      onBlur={(e) => {
        if (e.target.value !== (value ?? "")) void onSave(e.target.value.trim() ? e.target.value : null);
      }}
    />
  );
}

function OrderForm({
  task,
  members,
  receivers,
  currentRates,
  onDone,
}: {
  task: TaskRowData;
  members: MemberOpt[];
  receivers: Opt[];
  currentRates: Record<number, number>;
  onDone: (message: string) => void;
}) {
  const { status, run, busy } = useSaver();
  const [receiver, setReceiver] = useState<number | null>(task.receiverShokuseiId ?? receivers[0]?.id ?? null);
  const [assignee, setAssignee] = useState<number | null>(task.receiverShokuseiId !== null ? task.assigneeMemberId : null);
  const est = task.estimatedHours ? Number(task.estimatedHours) : null;
  const rate = receiver !== null && Object.hasOwn(currentRates, receiver) ? currentRates[receiver] : null;
  const suggestion = est !== null && rate !== null ? cost(est, rate) : null;
  const [amount, setAmount] = useState<string>(task.orderAmount !== null ? String(task.orderAmount) : suggestion !== null ? String(suggestion) : "");
  const candidates = members.filter((m) => receiver !== null && m.shokuseiIds.includes(receiver));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run("PUT", `/api/tasks/${task.id}/order`, {
          receiverShokuseiId: receiver,
          assigneeMemberId: assignee,
          orderAmount: amount,
        }, "依頼を保存しました").then((r) => {
          if (r.ok) onDone("依頼を保存しました");
        });
      }}
    >
      <p className="text-sm">
        「{task.title}」を他の職制に頼みます。依頼元はこのプロジェクトの職制です。検収すると合意金額が受け手の社内売上・依頼元の社内外注になります。
      </p>
      <label>
        <span className="field-label">受け手の職制</span>
        <select
          className="select"
          value={receiver ?? ""}
          onChange={(e) => {
            const r = e.target.value ? Number(e.target.value) : null;
            setReceiver(r);
            setAssignee(null);
            const rt = r !== null && Object.hasOwn(currentRates, r) ? currentRates[r] : null;
            if (est !== null && rt !== null) setAmount(String(cost(est, rt)));
          }}
        >
          {receivers.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="field-label">担当（受け手職制のメンバー）</span>
        <select className="select" value={assignee ?? ""} onChange={(e) => setAssignee(e.target.value ? Number(e.target.value) : null)}>
          <option value="">未定（受け手が決める）</option>
          {candidates.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        {candidates.length === 0 ? <span className="text-xs text-muted">この職制に所属するメンバーがいません</span> : null}
      </label>
      <label>
        <span className="field-label">合意金額（円）</span>
        <input className="input" type="number" min={0} step={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <span className="mt-1 block text-xs text-muted">
          {suggestion !== null && rate !== null
            ? `提案：見込み ${formatHours(est!)} × 単価 ${formatNumber(rate)} 円 = ${formatYen(suggestion)}`
            : "見込み時間を入れると、受け手の単価から金額を提案します"}
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={busy || receiver === null}>
          頼む
        </button>
        {task.receiverShokuseiId !== null ? (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm("依頼を取り消して自職制のタスクに戻しますか？（担当は外れます）")) {
                void run("DELETE", `/api/tasks/${task.id}/order`, undefined, "依頼を取り消しました").then((r) => {
                  if (r.ok) onDone("依頼を取り消しました");
                });
              }
            }}
          >
            依頼を取り消す
          </button>
        ) : null}
        <SaverMessage status={status} />
      </div>
    </form>
  );
}
