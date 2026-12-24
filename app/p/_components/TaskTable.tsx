"use client";
/**
 * プロジェクトのタスク表。行追加・インライン編集（変更したら即保存）・並べ替え（@dnd-kit/sortable）。
 * 「他の職制に頼む」：受け手職制・担当（受け手職制のメンバー）・合意金額（見込み時間 × 受け手の単価を初期値に提案）
 * 「再依頼」：受けたオーダーの一部を受け手がさらに別の職制に頼む。親の行の下に字下げで並ぶ（並べ替えは 1 段目だけ）
 * 「返事」：頼まれた職制の職制長・上長が「受ける」か「相談する」（ひとこと）で返す（task.respondOrder）。依頼元には「返事待ち」「相談中：ひとこと」が出る。
 * 「検収」：依頼元職制の権限者（task.accept）。受けた依頼だけ検収できる。
 * 行ごとの権限（perms）はサーバで app/p/_lib/task-perms.ts から出したもの。保存はすべて API 側で同じ判定を通す。
 * 実績時間・コストはサーバで集計済みの値（承認済み／未承認を分けて表示）。
 */
import { useState, type ReactNode } from "react";
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowElbowDownRight, CheckCircle, DotsSixVertical, Handshake, Plus, Trash } from "@phosphor-icons/react";
import { Badge, Button, IconPicker, ItemIcon, Modal } from "@/components/ui";
import { cost } from "@/lib/pl/cost";
import { splitByHours, tierLabel } from "@/lib/pl/orders";
import { orderResponseLabel, orderResponseTone, type OrderResponse } from "@/lib/order-response";
import { formatDate, formatHours, formatMan, formatNumber, formatYen } from "@/lib/format";
import { JUDGEMENTS, JUDGEMENT_LABEL, TASK_STATUS, TASK_STATUSES, isTaskClosed } from "@/lib/status";
import type { Judgement, TaskStatus } from "@/db/schema";
import type { ItemIconKey } from "@/lib/item-icons";
import { EXTERNAL_LABEL, nameWithExternal } from "@/lib/master-labels";
import { SaverMessage, useSaver } from "./useSaver";
import { SavedSelect } from "./SavedSelect";
import { SavedDateInput } from "./SavedDateInput";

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
  icon: string | null;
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
  /** 受け手の返事（lib/order-response.ts）。依頼でなければ none。 */
  response: OrderResponse;
  /** 相談中のひとこと。 */
  returnNote: string | null;
  /** 受け手として返事ができる（task.respondOrder）。 */
  canRespond: boolean;
  /** 会社DB から来て追いかけているオーダー（担当・件名・開始・期日は会社DB に合わせるので直せない・消せない）。 */
  sheetOrder?: boolean;
};

export type TaskPerms = { own: boolean; work: boolean; accept: boolean; reorder: boolean; assign: boolean };

/** external：外部の人（担当の名前の横に「外部」を出す）。外部の人は自職制のタスクの担当にだけ選べる（受けたオーダーは受け手の職制の人だけ）。 */
export type MemberOpt = { id: number; name: string; shokuseiIds: number[]; external?: boolean };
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
  const [newIcon, setNewIcon] = useState<ItemIconKey | null>(null);
  const [ordering, setOrdering] = useState<TaskRowData | null>(null);
  const [reordering, setReordering] = useState<TaskRowData | null>(null);
  const [returning, setReturning] = useState<TaskRowData | null>(null);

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
          {showCost ? "コストはログを書いた人の実際の給与から出した時給と、個人インフラ（手当・ツール）で数えます（残業は割増、法定福利費込み）" : ""}
        </span>
        {/* 保存の表示が出入りしても左の説明文の折り返しが変わらないよう、置き場の幅を先に取っておく */}
        <span className="flex min-w-[6em] shrink-0 justify-end">
          <SaverMessage status={status} />
        </span>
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
                            <IconPicker icon={t.icon} label="タスクのアイコン" onChange={(icon) => void run("PATCH", `/api/tasks/${t.id}`, { icon })} />
                          ) : t.icon ? (
                            <span className="mt-2 shrink-0"><ItemIcon icon={t.icon} /></span>
                          ) : null}
                          {t.perms.own && !t.sheetOrder ? (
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
                          {t.sheetOrder ? (
                            <span className="mt-1 shrink-0" title="会社DB のタスクから来たオーダー。担当・件名・開始・期日は会社DB に合わせます">
                              <Badge tone="info">会社DB</Badge>
                            </span>
                          ) : null}
                          </div>
                        </td>
                        <td>
                          {t.perms.assign && !t.sheetOrder ? (
                            <SavedSelect
                              aria-label="担当"
                              className="select min-w-28"
                              value={t.assigneeMemberId === null ? "" : String(t.assigneeMemberId)}
                              onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { assigneeMemberId: v ? Number(v) : null })}
                            >
                              <option value="">—</option>
                              {members
                                .filter((m) => t.receiverShokuseiId === null || m.shokuseiIds.includes(t.receiverShokuseiId))
                                .map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {nameWithExternal(m.name, m.external)}
                                  </option>
                                ))}
                            </SavedSelect>
                          ) : (
                            <AssigneeName member={members.find((m) => m.id === t.assigneeMemberId)} />
                          )}
                          {t.perms.assign && members.find((m) => m.id === t.assigneeMemberId)?.external ? (
                            <span className="ml-1">
                              <Badge tone="warning">{EXTERNAL_LABEL}</Badge>
                            </span>
                          ) : null}
                          {t.response === "received" ? (
                            <div className="text-xs text-muted">{t.assigneeMemberId !== null ? "このオーダーの主" : "担当が未定"}</div>
                          ) : null}
                        </td>
                        <td className={`hub-dates ${!isTaskClosed(t.status) && t.dueDate && t.dueDate < today ? "hub-overdue" : ""}`}>
                          <DateCell canEdit={t.perms.work && !t.sheetOrder} value={t.startDate} label="開始日" onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { startDate: v })} />
                          <DateCell canEdit={t.perms.work && !t.sheetOrder} value={t.dueDate} label="締め切り" onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { dueDate: v })} />
                          {t.completedAt ? <div className="text-xs text-muted">完了 {formatDate(t.completedAt)}</div> : null}
                        </td>
                        <td>
                          {t.perms.work ? (
                            <SavedSelect
                              aria-label="状態"
                              className="select min-w-24"
                              value={t.status}
                              onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { status: v })}
                            >
                              {TASK_STATUSES.filter((s) => t.perms.own || s !== "canceled" || t.status === "canceled").map((s) => (
                                <option key={s} value={s}>
                                  {TASK_STATUS[s].label}
                                </option>
                              ))}
                            </SavedSelect>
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
                              className="input text-right"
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
                              <SavedSelect
                                aria-label="判定"
                                className="select"
                                value={t.judgement ?? ""}
                                onSave={(v) => run("PATCH", `/api/tasks/${t.id}`, { judgement: v || null })}
                              >
                                <option value="">—</option>
                                {JUDGEMENTS.map((j) => (
                                  <option key={j} value={j}>
                                    {JUDGEMENT_LABEL[j]}
                                  </option>
                                ))}
                              </SavedSelect>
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
                            onReceive={() => {
                              if (window.confirm(`「${t.title}」を受けます（${shokuseiName(t.receiverShokuseiId)}の仕事になります）`)) void run("POST", `/api/tasks/${t.id}/respond`, { response: "receive" }, "受けました");
                            }}
                            onReturn={() => setReturning(t)}
                            onResend={() => {
                              if (window.confirm(`「${t.title}」をこのままもう一度頼みますか？（中身を変えるなら「変更」から）`)) void run("POST", `/api/tasks/${t.id}/resend`, undefined, "頼み直しました");
                            }}
                          />
                        </td>
                        <td>
                          {t.perms.own && !t.acceptedAt && !t.sheetOrder ? (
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
            void run("POST", `/api/projects/${projectId}/tasks`, { title, icon: newIcon }, "タスクを追加しました").then((r) => {
              if (r.ok) {
                setNewTitle("");
                setNewIcon(null);
              }
            });
          }}
        >
          <IconPicker icon={newIcon} label="新しいタスクのアイコン" onChange={setNewIcon} />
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

      <Modal open={returning !== null} onClose={() => setReturning(null)} title="依頼元に相談する">
        {returning ? (
          <ReturnForm
            task={returning}
            requesterName={shokuseiName(returning.requesterShokuseiId)}
            onDone={(text) => {
              setReturning(null);
              setStatus({ ok: true, text });
            }}
          />
        ) : null}
      </Modal>

      <Modal wide open={reordering !== null} onClose={() => setReordering(null)} title="受けた仕事を分担する">
        {reordering ? (
          <SplitForm
            parent={reordering}
            current={childrenOf.get(reordering.id) ?? []}
            receivers={shokusei.filter((x) => x.id !== reordering.receiverShokuseiId)}
            receiverName={shokuseiName(reordering.receiverShokuseiId)}
            shokuseiName={shokuseiName}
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
    <SavedDateInput aria-label={label} className="input w-36" value={value} onSave={onSave} />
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
  receivers,
  requesterName,
  orderRates,
  onDone,
}: {
  task: TaskRowData;
  receivers: Opt[];
  requesterName: string;
  orderRates: Record<number, number>;
  onDone: (message: string) => void;
}) {
  const { status, run, busy } = useSaver();
  const [receiver, setReceiver] = useState<number | null>(task.receiverShokuseiId ?? receivers[0]?.id ?? null);
  const est = task.estimatedHours ? Number(task.estimatedHours) : null;
  const rate = receiver !== null && Object.hasOwn(orderRates, receiver) ? orderRates[receiver] : null;
  const suggestion = est !== null && rate !== null ? cost(est, rate) : null;
  const [amount, setAmount] = useState<string>(task.orderAmount !== null ? String(task.orderAmount) : suggestion !== null ? String(suggestion) : "");

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run("PUT", `/api/tasks/${task.id}/order`, { receiverShokuseiId: receiver, orderAmount: amount }, "依頼を保存しました").then((r) => {
          if (r.ok) onDone("依頼を保存しました");
        });
      }}
    >
      <p className="text-sm">
        「{task.title}」を他の職制に頼みます。依頼元は{requesterName}です。頼むと、受け手の職制長・上長が「受ける」か「相談する」で返事をします。金額・受け手・締め切りを変えると返事待ちに戻ります。金額はこの仕事の予算で、受け手が別の職制と分担するときは、この額を見込み時間の比で分けます。受けてもらったあとに検収すると合意金額が受け手の社内売上・{requesterName}の社内外注になります。
      </p>
      <label>
        <span className="field-label">受け手の職制</span>
        <select
          className="select"
          value={receiver ?? ""}
          onChange={(e) => {
            const r = e.target.value ? Number(e.target.value) : null;
            setReceiver(r);
            const rt = r !== null && Object.hasOwn(orderRates, r) ? orderRates[r] : null;
            if (task.orderAmount === null && est !== null && rt !== null) setAmount(String(cost(est, rt)));
          }}
        >
          {receivers.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-muted">担当（個人）は受け手の職制長が決めます</span>
      </label>
      <label>
        <span className="field-label">予算（合意金額・円）</span>
        <input className="input" type="number" min={0} step={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <span className="mt-1 block text-xs text-muted">
          {suggestion !== null && rate !== null
            ? `目安：見込み ${formatHours(est!)} × 単価 ${formatNumber(rate)} 円 = ${formatYen(suggestion)}`
            : "見込み時間を入れると、受け手の単価から目安を出します"}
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
  onReceive,
  onReturn,
  onResend,
}: {
  t: TaskRowData;
  shokuseiName: (id: number | null) => string;
  busy: boolean;
  onAccept: () => void;
  onUnaccept: () => void;
  onOrder: () => void;
  onReorder: () => void;
  onReceive: () => void;
  onReturn: () => void;
  onResend: () => void;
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
      <OrderResponseCell t={t} busy={busy} onReceive={onReceive} onReturn={onReturn} onResend={onResend} />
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
            {t.perms.accept && t.status !== "canceled" && t.response === "received" ? (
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
        {t.perms.reorder && t.response === "received" ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onReorder} title="受けた仕事を自分の職制と別の職制で分ける">
            <Plus size={16} /> 分担する
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** 受け手の返事（返事待ち・受けた・相談中とひとこと）と、受け手の「受ける・相談する」、依頼元の「頼み直す」。 */
function OrderResponseCell({
  t,
  busy,
  onReceive,
  onReturn,
  onResend,
}: {
  t: TaskRowData;
  busy: boolean;
  onReceive: () => void;
  onReturn: () => void;
  onResend: () => void;
}) {
  if (t.response === "none" || t.status === "canceled") return null;
  const label = orderResponseLabel(t.response);
  return (
    <span className="flex flex-col gap-1 text-xs">
      <span className="flex flex-wrap items-center gap-1">
        <Badge tone={orderResponseTone(t.response)}>{label}</Badge>
        {t.canRespond && (t.response === "pending" || t.response === "returned") ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onReceive}>
            受ける
          </button>
        ) : null}
        {t.canRespond && t.response === "pending" ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onReturn}>
            相談する
          </button>
        ) : null}
        {t.perms.own && t.response === "returned" ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onResend}>
            このまま頼み直す
          </button>
        ) : null}
      </span>
      {t.response === "returned" && t.returnNote ? <span className="text-muted">相談：{t.returnNote}</span> : null}
    </span>
  );
}

/** 相談する：受ける前に、依頼元に聞きたいこと・変えてほしいことをひとことで返す。 */
function ReturnForm({ task, requesterName, onDone }: { task: TaskRowData; requesterName: string; onDone: (message: string) => void }) {
  const { status, run, busy } = useSaver();
  const [note, setNote] = useState("");
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run("POST", `/api/tasks/${task.id}/respond`, { response: "return", note }, "相談を送りました").then((r) => {
          if (r.ok) onDone("相談を送りました");
        });
      }}
    >
      <p className="text-sm">
        「{task.title}」を受ける前に、{requesterName}に聞きたいこと・変えてほしいこと（金額・締め切り・中身）を書きます。{requesterName}が中身を直して頼み直すと、もう一度返事をします。
      </p>
      <label>
        <span className="field-label">相談したいこと</span>
        <textarea className="input" rows={3} required maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：締め切りを 1 週間のばせますか" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={busy || !note.trim()}>
          相談を送る
        </button>
        <SaverMessage status={status} />
      </div>
    </form>
  );
}

type SplitLine = { key: string; id: number | null; title: string; receiverShokuseiId: number | null; hours: string; kpi: string; locked: boolean; amount: number | null };

let splitSeq = 0;

/**
 * 分担する（上から割る）：受けたオーダーを、自分の職制の分と別の職制への再依頼に分ける。
 * 金額は受けた額を見込み時間の比で割る（端数は自分の職制）。検収済み・中止の再依頼は割り直さない。保存時はサーバが同じ式で計算し直す。
 */
function SplitForm({
  parent,
  current,
  receivers,
  receiverName,
  shokuseiName,
  onDone,
}: {
  parent: TaskRowData;
  current: TaskRowData[];
  receivers: Opt[];
  receiverName: string;
  shokuseiName: (id: number | null) => string;
  onDone: (message: string) => void;
}) {
  const { status, run, busy } = useSaver();
  const [selfHours, setSelfHours] = useState(parent.estimatedHours ? String(Number(parent.estimatedHours)) : "");
  const [lines, setLines] = useState<SplitLine[]>(() =>
    current.map((c) => ({
      key: `c${c.id}`,
      id: c.id,
      title: c.title,
      receiverShokuseiId: c.receiverShokuseiId,
      hours: c.estimatedHours ? String(Number(c.estimatedHours)) : "",
      kpi: c.kpi ?? "",
      locked: c.acceptedAt !== null || c.status === "canceled",
      amount: c.orderAmount,
    })),
  );
  const blank = (): SplitLine => ({ key: `n${++splitSeq}`, id: null, title: "", receiverShokuseiId: receivers[0]?.id ?? null, hours: "", kpi: "", locked: false, amount: null });
  const num = (x: string) => (x !== "" && Number.isFinite(Number(x)) && Number(x) >= 0 ? Number(x) : 0);
  const open = lines.filter((l) => !l.locked);
  const acceptedTotal = lines.filter((l) => l.locked && current.find((c) => c.id === l.id)?.acceptedAt).reduce((a, l) => a + (l.amount ?? 0), 0);
  const pool = parent.orderAmount !== null ? parent.orderAmount - acceptedTotal : null;
  const split = pool !== null && pool >= 0 ? splitByHours(pool, [num(selfHours), ...open.map((l) => num(l.hours))]) : null;
  const amountOf = (l: SplitLine) => (l.locked ? l.amount : split ? split[1 + open.indexOf(l)] : null);
  const update = (key: string, patch: Partial<SplitLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  if (parent.orderAmount === null) {
    return <p className="text-sm">受けた額がまだ決まっていません。依頼元（頼んだ職制）に金額を入れてもらってから分担してください。</p>;
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          "POST",
          `/api/tasks/${parent.id}/reorders`,
          {
            selfHours: selfHours || "0",
            rows: open.map((l) =>
              l.id !== null
                ? { id: l.id, estimatedHours: l.hours || "0" }
                : { title: l.title, receiverShokuseiId: l.receiverShokuseiId, estimatedHours: l.hours || "0", kpi: l.kpi || null },
            ),
          },
          "分担を保存しました",
        ).then((r) => {
          if (r.ok) onDone("分担を保存しました");
        });
      }}
    >
      <p className="text-sm">
        {receiverName}が受けた「{parent.title}」（{formatYen(parent.orderAmount)}）を、{receiverName}の分と別の職制への依頼に分けます。
        金額は見込み時間の比で自動で割ります（端数は{receiverName}の分）。担当（個人）は、それぞれの職制の職制長が決めます。
      </p>
      <table className="table table-dense">
        <thead>
          <tr>
            <th>頼む中身</th>
            <th>職制</th>
            <th>KPI</th>
            <th className="num">見込み時間</th>
            <th className="num">金額</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="font-medium">{receiverName}の分（{parent.title}）</td>
            <td>{receiverName}</td>
            <td className="text-muted">{parent.kpi ?? ""}</td>
            <td className="num">
              <input aria-label={`${receiverName}の見込み時間`} className="input text-right" type="number" min={0} step={0.5} value={selfHours} onChange={(e) => setSelfHours(e.target.value)} />
            </td>
            <td className="num">{split ? formatYen(split[0]) : "—"}</td>
            <td />
          </tr>
          {lines.map((l) => (
            <tr key={l.key}>
              <td>
                {l.id === null ? (
                  <input aria-label="頼む中身" className="input" required maxLength={200} value={l.title} placeholder="例：デザイン" onChange={(e) => update(l.key, { title: e.target.value })} />
                ) : (
                  l.title
                )}
              </td>
              <td>
                {l.id === null ? (
                  <select aria-label="頼む職制" className="select" value={l.receiverShokuseiId ?? ""} onChange={(e) => update(l.key, { receiverShokuseiId: e.target.value ? Number(e.target.value) : null })}>
                    {receivers.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  shokuseiName(l.receiverShokuseiId)
                )}
              </td>
              <td>
                {l.id === null ? (
                  <input aria-label="KPI" className="input" maxLength={1000} value={l.kpi} placeholder="例：2 案・期待どおり以上" onChange={(e) => update(l.key, { kpi: e.target.value })} />
                ) : (
                  <span className="text-muted">{l.kpi}</span>
                )}
              </td>
              <td className="num">
                {l.locked ? (
                  l.hours ? formatHours(Number(l.hours)) : "—"
                ) : (
                  <input aria-label="見込み時間" className="input text-right" type="number" min={0} step={0.5} value={l.hours} onChange={(e) => update(l.key, { hours: e.target.value })} />
                )}
              </td>
              <td className="num">
                {amountOf(l) !== null ? formatYen(amountOf(l)!) : "—"}
                {l.locked ? <div className="text-xs text-muted">{current.find((c) => c.id === l.id)?.acceptedAt ? "検収済み" : "中止"}</div> : null}
              </td>
              <td>
                {l.id === null ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                    外す
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLines((ls) => [...ls, blank()])}>
          <Plus size={16} /> 別の職制に頼む行を足す
        </button>
        {pool !== null && pool < 0 ? <span className="text-xs text-error">検収済みの依頼が受けた額を超えています</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={busy || split === null || open.some((l) => l.id === null && (!l.title.trim() || l.receiverShokuseiId === null))}>
          分担を保存する
        </button>
        <SaverMessage status={status} />
      </div>
    </form>
  );
}

/** 担当の名前（外部の人には「外部」を付ける）。 */
function AssigneeName({ member }: { member: MemberOpt | undefined }) {
  if (!member) return <>—</>;
  return (
    <span className="inline-flex items-center gap-1">
      {member.name}
      {member.external ? <Badge tone="warning">{EXTERNAL_LABEL}</Badge> : null}
    </span>
  );
}
