"use client";
/**
 * プロジェクトのタスク表。行追加・インライン編集（変更したら即保存）・並べ替え（@dnd-kit/sortable）。
 * 「他の職制に頼む」：受け手職制・担当（受け手職制のメンバー）・合意金額（見込み時間 × 受け手の単価を初期値に提案）
 * 「再依頼」：受けたオーダーの一部を受け手がさらに別の職制に頼む。親の行の下に字下げで並ぶ（並べ替えは 1 段目だけ）
 * 「検収」：依頼元職制の権限者（task.accept）。
 * 行ごとの権限（perms）はサーバで app/p/_lib/task-perms.ts から出したもの。保存はすべて API 側で同じ判定を通す。
 * 実績時間・コストはサーバで集計済みの値（承認済み／未承認を分けて表示）。
 */
import { useState, type ReactNode } from "react";
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowElbowDownRight, CheckCircle, DotsSixVertical, Handshake, Plus, Trash } from "@phosphor-icons/react";
import { Badge, Button, Modal } from "@/components/ui";
import { cost } from "@/lib/pl/cost";
import { tierLabel } from "@/lib/pl/orders";
import { formatDate, formatHours, formatMan, formatNumber, formatYen } from "@/lib/format";
import { JUDGEMENTS, JUDGEMENT_LABEL, TASK_STATUS, TASK_STATUSES, isTaskClosed } from "@/lib/status";
import type { Judgement, TaskStatus } from "@/db/schema";
import { SaverMessage, useSaver } from "./useSaver";

export type TaskActual = {
  approvedHours: number;
  pendingHours: number;
  /** 円。合計の円を見られない人（cost.viewTotal なし）には null で渡す（列ごと出さない）。 */
  approvedCost: number | null;
  pendingCost: number | null;
  /** 時給が引けないログがある（その分は円に入っていない）。 */
  missingWage: boolean;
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
  /** 再依頼の親（受けたオーダー）。null = プロジェクトのタスク。 */
  parentTaskId: number | null;
  /** 依頼元の職制（再依頼は親の受け手）。 */
  requesterShokuseiId: number;
  /** 受け手が何次受けか（元請け = 1 次。依頼でなければ null）。 */
  tier: number | null;
  perms: TaskPerms;
};

export type TaskPerms = { own: boolean; work: boolean; accept: boolean; reorder: boolean };

export type MemberOpt = { id: number; name: string; shokuseiIds: number[] };
type Opt = { id: number; name: string };

export function TaskTable({
  projectId,
  tasks,
  members,
  shokusei,
  orderRates,
  totals,
  canAdd,
  today,
}: {
  projectId: number;
  /** 1 段目のタスクと再依頼。再依頼は親の後ろに来ていなくてもよい（ここで親の下に並べ直す）。 */
  tasks: TaskRowData[];
  /** 表の合計（サーバで lib/pl の式で集計済み）。 */
  totals: { estimatedHours: number; actual: TaskActual };
  members: MemberOpt[];
  /** 依頼先に選べる職制（アーカイブしていないもの。依頼元は行ごとに外す）。 */
  shokusei: Opt[];
  /** 社内外注の単価（職制 id → 円、今の期）。合意金額の提案にだけ使う。 */
  orderRates: Record<number, number>;
  /** タスクの追加・並べ替え（project.editContent）。 */
  canAdd: boolean;
  today: string;
}) {
  const { status, run, busy, setStatus } = useSaver();
  const topLevel = (list: TaskRowData[]) => list.filter((t) => t.parentTaskId === null).map((t) => t.id);
  const [order, setOrder] = useState<number[]>(() => topLevel(tasks));
  const [newTitle, setNewTitle] = useState("");
  const [ordering, setOrdering] = useState<TaskRowData | null>(null);
  const [reordering, setReordering] = useState<TaskRowData | null>(null);

  // 再取得で新しいタスクが来たら並び順を合わせ直す
  const [prevTasks, setPrevTasks] = useState(tasks);
  if (prevTasks !== tasks) {
    setPrevTasks(tasks);
    setOrder(topLevel(tasks));
  }

  const byId = new Map(tasks.map((t) => [t.id, t]));
  // 円はサーバが見せてよい人にだけ入れて渡す（cost.viewTotal）。null なら列ごと出さない
  const showCost = totals.actual.approvedCost !== null;
  const childrenOf = new Map<number, TaskRowData[]>();
  for (const t of tasks) {
    if (t.parentTaskId === null) continue;
    const l = childrenOf.get(t.parentTaskId);
    if (l) l.push(t);
    else childrenOf.set(t.parentTaskId, [t]);
  }
  const descendants = (id: number, depth: number): { t: TaskRowData; depth: number }[] =>
    (childrenOf.get(id) ?? []).flatMap((c) => [{ t: c, depth }, ...descendants(c.id, depth + 1)]);
  const roots = order.map((id) => byId.get(id)).filter((t): t is TaskRowData => t !== undefined);
  const rows = roots.flatMap((t) => [{ t, depth: 0 }, ...descendants(t.id, 1)]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const shokuseiName = (id: number | null) => shokusei.find((r) => r.id === id)?.name ?? "—";

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const next = arrayMove(order, order.indexOf(Number(active.id)), order.indexOf(Number(over.id)));
    setOrder(next);
    void run("POST", `/api/projects/${projectId}/tasks/reorder`, { ids: next }, "並び順を保存しました").then((r) => {
      if (!r.ok) setOrder(topLevel(tasks));
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-5 items-center justify-between gap-4">
        <span className="text-xs text-muted">
          実績はログの時間（承認済み）。未承認の分は下段に小さく出します。
          {showCost ? "コストはログを書いた人の実際の給与から出した時給で数えます（残業は割増、法定福利費込み）" : ""}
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
                {showCost ? <th className="num">コスト</th> : null}
                <th>判定と理由</th>
                <th>他職制への依頼</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              <SortableContext items={order} strategy={verticalListSortingStrategy}>
                {rows.map(({ t, depth }) => {
                  const cells = (handle: ReactNode) => (
                      <>
                        <td className="w-6">{depth === 0 && canAdd ? handle : null}</td>
                        <td className="min-w-48">
                          <div className="flex items-start gap-1" style={{ paddingLeft: depth > 0 ? `${(depth - 1) * 16}px` : undefined }}>
                          {depth > 0 ? (
                            <span className="mt-2 shrink-0 text-muted" title="受けたオーダーからの再依頼">
                              <ArrowElbowDownRight size={16} />
                            </span>
                          ) : null}
                          {t.perms.own ? (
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
                            <span className="py-1">{t.title}</span>
                          )}
                          </div>
                        </td>
                        <td>
                          {t.perms.work ? (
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
                          <DateCell canEdit={t.perms.work} value={t.startDate} label="開始日" onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { startDate: v })} />
                          <DateCell canEdit={t.perms.work} value={t.dueDate} label="締め切り" onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { dueDate: v })} />
                          {t.completedAt ? <div className="text-xs text-muted">完了 {formatDate(t.completedAt)}</div> : null}
                        </td>
                        <td>
                          {t.perms.work ? (
                            <select
                              aria-label="状態"
                              className="select min-w-24"
                              value={t.status}
                              onChange={(e) => void run("PATCH", `/api/tasks/${t.id}`, { status: e.target.value })}
                            >
                              {TASK_STATUSES.filter((s) => t.perms.own || s !== "canceled" || t.status === "canceled").map((s) => (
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
                          <TextCell canEdit={t.perms.own} value={t.kpi} label="KPI" k={`${t.id}-${t.updatedAt}`} onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { kpi: v })} />
                        </td>
                        <td className="num">
                          {t.perms.work ? (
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
                        {showCost ? (
                          <td className="num">
                            {formatMan(t.actual.approvedCost ?? 0, 1)}
                            {(t.actual.pendingCost ?? 0) > 0 ? <div className="text-xs text-muted">未承認 {formatMan(t.actual.pendingCost ?? 0, 1)}</div> : null}
                            {t.actual.missingWage ? <div className="text-xs text-error">時給なしあり</div> : null}
                          </td>
                        ) : null}
                        <td className="min-w-40">
                          {t.perms.own ? (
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
                        <td className="min-w-48">
                          <OrderCell
                            t={t}
                            shokuseiName={shokuseiName}
                            busy={busy}
                            onAccept={() => {
                              if (window.confirm(`「${t.title}」を検収します（合意金額 ${formatYen(t.orderAmount ?? 0)} で支払いが確定します）`)) void run("POST", `/api/tasks/${t.id}/accept`, undefined, "検収しました");
                            }}
                            onUnaccept={() => {
                              if (window.confirm("検収を取り消しますか？（PL の社内売上・社内外注から外れます）")) void run("DELETE", `/api/tasks/${t.id}/accept`, undefined, "検収を取り消しました");
                            }}
                            onOrder={() => setOrdering(t)}
                            onReorder={() => setReordering(t)}
                          />
                        </td>
                        <td>
                          {t.perms.own && !t.acceptedAt ? (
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
                  );
                  return depth === 0 ? (
                    <SortableRow key={t.id} id={t.id} disabled={!canAdd}>
                      {cells}
                    </SortableRow>
                  ) : (
                    <tr key={t.id} className="hub-reorder-row">
                      {cells(null)}
                    </tr>
                  );
                })}
              </SortableContext>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={showCost ? 12 : 11} className="text-muted">
                    タスクはまだありません
                  </td>
                </tr>
              ) : (
                <tr className="hub-total-row">
                  <td />
                  <td colSpan={5} className="text-xs text-muted">
                    合計（{rows.length} 件{rows.length !== roots.length ? `・うち再依頼 ${rows.length - roots.length} 件` : ""}）
                  </td>
                  <td className="num">{formatHours(totals.estimatedHours)}</td>
                  <td className="num">
                    {formatHours(totals.actual.approvedHours)}
                    {totals.actual.pendingHours > 0 ? <div className="text-xs text-muted">未承認 {formatHours(totals.actual.pendingHours)}</div> : null}
                  </td>
                  {showCost ? (
                    <td className="num">
                      {formatMan(totals.actual.approvedCost ?? 0, 1)}
                      {(totals.actual.pendingCost ?? 0) > 0 ? <div className="text-xs text-muted">未承認 {formatMan(totals.actual.pendingCost ?? 0, 1)}</div> : null}
                    </td>
                  ) : null}
                  <td colSpan={3} />
                </tr>
              )}
            </tbody>
          </table>
        </DndContext>
      </div>

      {canAdd ? (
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
            receivers={shokusei.filter((x) => x.id !== ordering.requesterShokuseiId)}
            requesterName={shokuseiName(ordering.requesterShokuseiId)}
            orderRates={orderRates}
            onDone={(text) => {
              setOrdering(null);
              setStatus({ ok: true, text });
            }}
          />
        ) : null}
      </Modal>

      <Modal open={reordering !== null} onClose={() => setReordering(null)} title="受けた仕事の一部を別の職制に頼む">
        {reordering ? (
          <ReorderForm
            parent={reordering}
            members={members}
            receivers={shokusei.filter((x) => x.id !== reordering.receiverShokuseiId)}
            requesterName={shokuseiName(reordering.receiverShokuseiId)}
            orderRates={orderRates}
            onDone={(text) => {
              setReordering(null);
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
  requesterName,
  orderRates,
  onDone,
}: {
  task: TaskRowData;
  members: MemberOpt[];
  receivers: Opt[];
  requesterName: string;
  orderRates: Record<number, number>;
  onDone: (message: string) => void;
}) {
  const { status, run, busy } = useSaver();
  const [receiver, setReceiver] = useState<number | null>(task.receiverShokuseiId ?? receivers[0]?.id ?? null);
  const [assignee, setAssignee] = useState<number | null>(task.receiverShokuseiId !== null ? task.assigneeMemberId : null);
  const est = task.estimatedHours ? Number(task.estimatedHours) : null;
  const rate = receiver !== null && Object.hasOwn(orderRates, receiver) ? orderRates[receiver] : null;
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
        「{task.title}」を他の職制に頼みます。依頼元は{requesterName}です。検収すると合意金額が受け手の社内売上・{requesterName}の社内外注になります。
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
            const rt = r !== null && Object.hasOwn(orderRates, r) ? orderRates[r] : null;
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

function OrderCell({
  t,
  shokuseiName,
  busy,
  onAccept,
  onUnaccept,
  onOrder,
  onReorder,
}: {
  t: TaskRowData;
  shokuseiName: (id: number | null) => string;
  busy: boolean;
  onAccept: () => void;
  onUnaccept: () => void;
  onOrder: () => void;
  onReorder: () => void;
}) {
  if (t.receiverShokuseiId === null) {
    return t.perms.own ? (
      <button type="button" className="btn btn-secondary btn-sm" onClick={onOrder}>
        <Handshake size={16} /> 他の職制に頼む
      </button>
    ) : (
      <span className="text-muted">自職制</span>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <span className="inline-flex flex-wrap items-center gap-1">
        <Handshake size={16} />
        <span className="text-xs text-muted">{shokuseiName(t.requesterShokuseiId)} →</span>
        {shokuseiName(t.receiverShokuseiId)}
        {t.tier !== null ? <Badge>{tierLabel(t.tier)}</Badge> : null}
      </span>
      <span className="num text-xs text-muted">{t.orderAmount !== null ? formatYen(t.orderAmount) : "金額未定"}</span>
      <span className="flex flex-wrap items-center gap-1 text-xs">
        {t.acceptedAt ? (
          <>
            <Badge tone="success">
              <CheckCircle size={16} /> 検収 {formatDate(t.acceptedAt)}
            </Badge>
            {t.perms.accept ? (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onUnaccept}>
                取消
              </button>
            ) : null}
          </>
        ) : (
          <>
            <Badge tone={t.status === "canceled" ? "default" : "warning"}>{t.status === "canceled" ? "中止" : "未検収"}</Badge>
            {t.perms.accept && t.status !== "canceled" ? (
              <button type="button" className="btn btn-primary btn-sm" disabled={busy || t.orderAmount === null} onClick={onAccept}>
                検収
              </button>
            ) : null}
            {t.perms.own ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onOrder}>
                変更
              </button>
            ) : null}
          </>
        )}
        {t.perms.reorder ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onReorder} title="受けた仕事の一部を別の職制に頼む">
            <Plus size={16} /> 再依頼
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** 再依頼：受けたオーダー（parent）の一部を、受け手がさらに別の職制に頼む。 */
function ReorderForm({
  parent,
  members,
  receivers,
  requesterName,
  orderRates,
  onDone,
}: {
  parent: TaskRowData;
  members: MemberOpt[];
  receivers: Opt[];
  requesterName: string;
  orderRates: Record<number, number>;
  onDone: (message: string) => void;
}) {
  const { status, run, busy } = useSaver();
  const [title, setTitle] = useState("");
  const [receiver, setReceiver] = useState<number | null>(receivers[0]?.id ?? null);
  const [assignee, setAssignee] = useState<number | null>(null);
  const [hours, setHours] = useState("");
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState(parent.dueDate ?? "");
  const rate = receiver !== null && Object.hasOwn(orderRates, receiver) ? orderRates[receiver] : null;
  const est = hours !== "" && Number.isFinite(Number(hours)) ? Number(hours) : null;
  const suggestion = est !== null && rate !== null ? cost(est, rate) : null;
  const candidates = members.filter((m) => receiver !== null && m.shokuseiIds.includes(receiver));
  const left = parent.orderAmount !== null && amount !== "" ? parent.orderAmount - Number(amount) : null;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          "POST",
          `/api/tasks/${parent.id}/reorders`,
          { title, receiverShokuseiId: receiver, assigneeMemberId: assignee, orderAmount: amount, dueDate: dueDate || null },
          "再依頼しました",
        ).then((r) => {
          if (r.ok) onDone("再依頼しました");
        });
      }}
    >
      <p className="text-sm">
        {requesterName}が受けた「{parent.title}」（{parent.orderAmount !== null ? formatYen(parent.orderAmount) : "金額未定"}）の一部を、別の職制に頼みます。
        依頼元は{requesterName}です。検収すると合意金額が受け手の社内売上・{requesterName}の社内外注になります。
      </p>
      <label>
        <span className="field-label">頼む中身（タスク名）</span>
        <input className="input" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例：アートディレクション" />
      </label>
      <label>
        <span className="field-label">受け手の職制</span>
        <select
          className="select"
          value={receiver ?? ""}
          onChange={(e) => {
            setReceiver(e.target.value ? Number(e.target.value) : null);
            setAssignee(null);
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
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="w-32">
          <span className="field-label">見込み時間</span>
          <input className="input text-right" type="number" min={0} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)} />
        </label>
        <label className="w-44">
          <span className="field-label">合意金額（円）</span>
          <input className="input text-right" type="number" min={0} step={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="w-40">
          <span className="field-label">締め切り</span>
          <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-col gap-1 text-xs text-muted">
        {suggestion !== null && rate !== null ? (
          <span className="inline-flex items-center gap-2">
            提案：{formatHours(est!)} × 単価 {formatNumber(rate)} 円 = {formatYen(suggestion)}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAmount(String(suggestion))}>
              使う
            </button>
          </span>
        ) : (
          <span>見込み時間を入れると、受け手の単価から金額を提案します</span>
        )}
        {left !== null ? (
          <span className={left < 0 ? "text-error" : ""}>
            {requesterName}の手元に残る分（受けた額 − この再依頼）：{formatYen(left)}
            {left < 0 ? "（受けた額を超えています）" : ""}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={busy || receiver === null || !title.trim()}>
          頼む
        </button>
        <SaverMessage status={status} />
      </div>
    </form>
  );
}
