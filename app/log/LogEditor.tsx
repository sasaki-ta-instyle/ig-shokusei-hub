"use client";
/**
 * やったことログの行入力（1 行 = 1 フォーム）。
 * 会社 → 仕事 → タスクの選択肢は前の選択で絞る（自由入力にしない）。保存・削除は ./actions（サーバで再検証）。
 * 「今週の担当タスクから行を作る」は、未保存の行を下書きとして足すだけ（時間を入れて保存する）。
 * 定例など毎回ある行は「コピー」（今週の行から）と「先週の行からコピー」で下書きにできる（copyOf。保存するまで DB には入らない）。
 */
import { owningShokuseiId } from "@/lib/log/work-shokusei";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Copy, ListChecks, Plus, Trash } from "@phosphor-icons/react";
import type { ActionFormResult } from "@/components/ui";
import { deleteLog, saveLog } from "./actions";

export type Opt = { id: number; name: string };
export type ProjectOpt = Opt & { companyId: number | null; shokuseiId: number };
export type TaskOpt = Opt & { projectId: number; receiverShokuseiId: number | null };
/** 仮想プロジェクト（会社DB とつないだプロジェクト）で選べる会社DB のタスク。 */
export type SheetTaskOpt = { projectId: number; taskNo: string; label: string };

export type LogRowData = {
  id: number | null;
  shokuseiId: number;
  companyId: number | null;
  projectId: number | null;
  taskId: number | null;
  /** 会社DB のタスクの No.（任意。仮想プロジェクトのときだけ）。空 = 選んでいない。 */
  sheetTaskNo: string;
  hours: string;
  /** うち残業（時間）。空欄 = 0。 */
  overtimeHours: string;
  description: string;
  deliverableUrl: string;
  noDeliverable: boolean;
  deliverableReason: string;
  resultNote: string;
};

/** shokuseiId = 時間を付ける職制（タスクを持つ職制。自分がそこに所属していなければ null で既定の職制）。 */
export type Suggestion = { taskId: number; projectId: number; companyId: number | null; title: string; shokuseiId: number | null };

type Options = { shokusei: Opt[]; companies: Opt[]; projects: ProjectOpt[]; tasks: TaskOpt[]; sheetTasks: SheetTaskOpt[] };

/** 先週の行（コピーの元）。label は「会社 / 仕事 / タスク ・ やったこと」。 */
export type CopySource = { id: number; label: string; hours: string; data: LogRowData };

/**
 * コピーした行の中身：id は無し（新しい行）。残業と結果の数字はその週ごとに違うので空にする。
 * 今は選べない職制・会社・仕事・タスク（終わった仕事など）は外す（選択肢に無い値を送らない。サーバでも再検証する）。
 */
function copyOf(src: LogRowData, options: Options, defaultShokuseiId: number): Partial<LogRowData> {
  const has = (list: { id: number }[], id: number | null) => id !== null && list.some((x) => x.id === id);
  const projectId = has(options.projects, src.projectId) ? src.projectId : null;
  return {
    shokuseiId: has(options.shokusei, src.shokuseiId) ? src.shokuseiId : defaultShokuseiId,
    companyId: has(options.companies, src.companyId) ? src.companyId : null,
    projectId,
    taskId: projectId !== null && has(options.tasks, src.taskId) ? src.taskId : null,
    sheetTaskNo:
      projectId !== null && options.sheetTasks.some((t) => t.projectId === projectId && t.taskNo === src.sheetTaskNo) ? src.sheetTaskNo : "",
    hours: src.hours,
    overtimeHours: "",
    description: src.description,
    deliverableUrl: src.deliverableUrl,
    noDeliverable: src.noDeliverable,
    deliverableReason: src.deliverableReason,
    resultNote: "",
  };
}

/** 同じ行かどうか（先週の行を、今週もう書いてあれば候補から外す）。 */
const sameKey = (r: Pick<LogRowData, "projectId" | "taskId" | "description">) => `${r.projectId ?? ""}|${r.taskId ?? ""}|${r.description.trim()}`;

let draftSeq = 0;

export function LogEditor({
  weekStart,
  rows,
  options,
  defaultShokuseiId,
  suggestions,
  lastWeek,
}: {
  weekStart: string;
  rows: LogRowData[];
  options: Options;
  defaultShokuseiId: number;
  suggestions: Suggestion[];
  lastWeek: CopySource[];
}) {
  const [drafts, setDrafts] = useState<{ key: string; data: LogRowData }[]>([]);
  const blank = (over: Partial<LogRowData> = {}): { key: string; data: LogRowData } => ({
    key: `draft-${++draftSeq}`,
    data: {
      id: null,
      shokuseiId: defaultShokuseiId,
      companyId: null,
      projectId: null,
      taskId: null,
      sheetTaskNo: "",
      hours: "",
      overtimeHours: "",
      description: "",
      deliverableUrl: "",
      noDeliverable: false,
      deliverableReason: "",
      resultNote: "",
      ...over,
    },
  });

  const usedTaskIds = new Set([...rows, ...drafts.map((d) => d.data)].map((r) => r.taskId));
  const remaining = suggestions.filter((s) => !usedTaskIds.has(s.taskId));
  const written = new Set([...rows, ...drafts.map((d) => d.data)].map(sameKey));
  const lastWeekLeft = lastWeek.filter((c) => !written.has(sameKey(c.data)));
  const addCopy = (src: LogRowData) => setDrafts((ds) => [...ds, blank(copyOf(src, options, defaultShokuseiId))]);

  return (
    <div className="flex flex-col gap-3">
      {rows.map((r) => (
        <LogRow key={r.id} weekStart={weekStart} data={r} options={options} onCopy={() => addCopy(r)} />
      ))}
      {drafts.map((d) => (
        <LogRow
          key={d.key}
          weekStart={weekStart}
          data={d.data}
          options={options}
          onSaved={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}
          onDiscard={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}
          onCopy={() => addCopy(d.data)}
        />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDrafts((ds) => [...ds, blank()])}>
          <Plus size={16} />
          行を足す
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={remaining.length === 0}
          onClick={() =>
            setDrafts((ds) => [
              ...ds,
              ...remaining.map((s) =>
                blank({
                  ...(s.shokuseiId !== null ? { shokuseiId: s.shokuseiId } : {}),
                  companyId: s.companyId,
                  projectId: s.projectId,
                  taskId: s.taskId,
                  description: s.title,
                }),
              ),
            ])
          }
        >
          <ListChecks size={16} />
          今週の担当タスクから行を作る{remaining.length > 0 ? `（${remaining.length}）` : ""}
        </button>
        {suggestions.length > 0 && remaining.length === 0 ? (
          <span className="text-xs text-muted">今週の担当タスクはすべて行になっています</span>
        ) : null}
        {suggestions.length === 0 ? <span className="text-xs text-muted">今週の担当タスクはありません</span> : null}
      </div>
      {lastWeek.length > 0 ? (
        <details className="rounded-[var(--r)] bg-surface px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold">
            先週の行からコピー（{lastWeekLeft.length}）
            <span className="ml-2 text-xs font-normal text-muted">定例など毎週ある行を、時間・やったこと・成果物ごと下書きにします。今週もう書いた行は出しません</span>
          </summary>
          {lastWeekLeft.length === 0 ? (
            <p className="mt-3 text-sm text-muted">先週の行はすべて今週も書いてあります</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {lastWeekLeft.map((c) => (
                <li key={c.id} className="flex items-center gap-3 rounded-[var(--r-sm)] bg-surface-2 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm" title={c.label}>{c.label}</span>
                  <span className="num text-sm text-muted">{c.hours}</span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => addCopy(c.data)}>
                    <Copy size={16} />
                    コピー
                  </button>
                </li>
              ))}
            </ul>
          )}
        </details>
      ) : null}
    </div>
  );
}

function LogRow({
  weekStart,
  data,
  options,
  onSaved,
  onDiscard,
  onCopy,
}: {
  weekStart: string;
  data: LogRowData;
  options: Options;
  onSaved?: () => void;
  onDiscard?: () => void;
  /** この行と同じ中身の下書きを足す（同じ週に何回もある定例など）。 */
  onCopy: () => void;
}) {
  const [companyId, setCompanyId] = useState<string>(data.companyId?.toString() ?? "");
  const [projectId, setProjectId] = useState<string>(data.projectId?.toString() ?? "");
  const [taskId, setTaskId] = useState<string>(data.taskId?.toString() ?? "");
  const [sheetTaskNo, setSheetTaskNo] = useState<string>(data.sheetTaskNo);
  const [noLink, setNoLink] = useState(data.noDeliverable);
  const [state, formAction, pending] = useActionState(saveLog, null);
  const [delState, delAction, deleting] = useActionState(deleteLog, null);
  const savedOnce = useRef(false);

  useEffect(() => {
    if (state?.ok && onSaved && !savedOnce.current) {
      savedOnce.current = true;
      onSaved();
    }
  }, [state, onSaved]);

  const projects = useMemo(
    () => options.projects.filter((p) => companyId === "" || p.companyId === null || String(p.companyId) === companyId),
    [options.projects, companyId],
  );
  const tasks = useMemo(() => options.tasks.filter((t) => String(t.projectId) === projectId), [options.tasks, projectId]);
  const sheetTasks = useMemo(() => options.sheetTasks.filter((t) => String(t.projectId) === projectId), [options.sheetTasks, projectId]);
  // 仕事・タスクを付けたら、行の職制はその持ち主の職制（自分がそこにもいるとき。サーバーも同じ決まりで保存する）
  const fixedShokuseiId = useMemo(() => {
    const p = options.projects.find((x) => String(x.id) === projectId);
    if (!p) return null;
    const t = options.tasks.find((x) => String(x.id) === taskId);
    const owning = owningShokuseiId(p.shokuseiId, t?.receiverShokuseiId ?? null);
    return options.shokusei.some((s) => s.id === owning) ? owning : null;
  }, [options.projects, options.tasks, options.shokusei, projectId, taskId]);
  const formId = data.id ? `log-${data.id}` : undefined;
  const isDraft = data.id === null;
  const result: ActionFormResult = delState ?? state;

  return (
    <form
      id={formId}
      className="card flex flex-col gap-3 !p-4"
      aria-label={isDraft ? "新しいログの行" : "ログの行"}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => formAction(fd));
      }}
    >
      <input type="hidden" name="weekStart" value={weekStart} />
      {data.id ? <input type="hidden" name="id" value={data.id} /> : null}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_minmax(0,1.6fr)_96px_96px] gap-3">
        <Labeled label="職制">
          {options.shokusei.length > 1 && fixedShokuseiId !== null ? (
            <>
              <input type="hidden" name="shokuseiId" value={fixedShokuseiId} />
              <div className="py-2 text-sm" title="仕事・タスクの職制に付きます">{options.shokusei.find((s) => s.id === fixedShokuseiId)?.name ?? "—"}</div>
            </>
          ) : options.shokusei.length > 1 ? (
            <select name="shokuseiId" className="select" defaultValue={data.shokuseiId} required>
              {options.shokusei.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          ) : (
            <>
              <input type="hidden" name="shokuseiId" value={data.shokuseiId} />
              <div className="py-2 text-sm">{options.shokusei.find((s) => s.id === data.shokuseiId)?.name ?? "—"}</div>
            </>
          )}
        </Labeled>
        <Labeled label="会社">
          <select
            name="companyId"
            className="select"
            value={companyId}
            onChange={(e) => {
              setCompanyId(e.target.value);
              setProjectId("");
              setTaskId("");
              setSheetTaskNo("");
            }}
          >
            <option value="">（会社なし）</option>
            {options.companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </Labeled>
        <Labeled label="仕事（プロジェクト）">
          <select
            name="projectId"
            className="select"
            value={projectId}
            onChange={(e) => {
              const p = options.projects.find((x) => String(x.id) === e.target.value);
              setProjectId(e.target.value);
              setTaskId("");
              setSheetTaskNo("");
              if (p?.companyId) setCompanyId(String(p.companyId));
            }}
          >
            <option value="">（仕事なし：教育・定例など）</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </Labeled>
        <Labeled label="タスク">
          <select name="taskId" className="select" value={taskId} onChange={(e) => setTaskId(e.target.value)} disabled={projectId === ""}>
            <option value="">（タスクなし：2 時間未満など）</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </Labeled>
        <Labeled label="時間">
          <input
            name="hours"
            type="number"
            min={0.5}
            max={80}
            step={0.5}
            defaultValue={data.hours}
            required
            className="input num text-right"
            aria-label="時間"
          />
        </Labeled>
        <Labeled label="うち残業">
          <input
            name="overtimeHours"
            type="number"
            min={0}
            max={80}
            step={0.5}
            defaultValue={data.overtimeHours}
            placeholder="0"
            className="input num text-right"
            aria-label="うち残業"
          />
        </Labeled>
      </div>
      {sheetTasks.length > 0 ? (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,3.2fr)_96px_96px] gap-3">
          <div />
          <div />
          <Labeled label="会社DB のタスク（任意）">
            <select name="sheetTaskNo" className="select" value={sheetTaskNo} onChange={(e) => setSheetTaskNo(e.target.value)}>
              <option value="">（選ばない）</option>
              {sheetTasks.map((t) => (
                <option key={t.taskNo} value={t.taskNo}>{t.label}</option>
              ))}
            </select>
          </Labeled>
        </div>
      ) : null}
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1.6fr)_minmax(0,1fr)] gap-3">
        <Labeled label="やったこと（1 行）">
          <input name="description" defaultValue={data.description} required maxLength={200} className="input" />
        </Labeled>
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="field-label !mb-0">{noLink ? "成果物が無い理由" : "成果物リンク"}</span>
            <label className="flex items-center gap-1 text-xs text-muted">
              <input type="checkbox" name="noDeliverable" checked={noLink} onChange={(e) => setNoLink(e.target.checked)} />
              リンクなし
            </label>
          </div>
          {noLink ? (
            <input name="deliverableReason" defaultValue={data.deliverableReason} required maxLength={200} className="input" placeholder="例：定例のため成果物なし" />
          ) : (
            <input name="deliverableUrl" type="url" defaultValue={data.deliverableUrl} required maxLength={500} className="input" placeholder="https://" />
          )}
        </div>
        <Labeled label="結果の数字（任意）">
          <input name="resultNote" defaultValue={data.resultNote} maxLength={200} className="input" placeholder="例：掲載 3 件" />
        </Labeled>
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary btn-sm" disabled={pending || deleting}>
          {pending ? "保存中…" : isDraft ? "追加" : "保存"}
        </button>
        {isDraft ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDiscard}>
            やめる
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={pending || deleting}
            onClick={() => {
              if (!window.confirm("この行を削除しますか？")) return;
              const fd = new FormData();
              fd.set("id", String(data.id));
              startTransition(() => delAction(fd));
            }}
          >
            <Trash size={16} />
            削除
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCopy} title="この行と同じ中身で新しい行を足します（保存するまで入りません）">
          <Copy size={16} />
          コピー
        </button>
        {result ? (
          <span role="status" className={`text-xs ${result.ok ? "text-[var(--color-badge-success-fg)]" : "text-error"}`}>
            {result.ok ? result.message : result.error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}
