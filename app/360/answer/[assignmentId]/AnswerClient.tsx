"use client";

/**
 * 111 問の回答。区分ごとに 1 画面（タブで移動）、最後に自由記述と提出。
 * はい／いいえ を押すたびに Server Action（app/360/actions.ts）で保存する。保存に失敗したら押す前に戻して知らせる。
 * 提出は 111 問そろったときだけ押せる。提出後・締め切り後は読むだけ。
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  CaretDown,
  Check,
  CheckCircle,
  CloudCheck,
  LockSimple,
  PaperPlaneTilt,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { Budoux } from "@/components/ui";
import { FREE_TEXT_PROMPTS, QUESTION_COUNT, QUESTIONS, SECTIONS } from "@/lib/r360/questions";
import { saveR360Answer, saveR360Comments, submitR360, type R360ActionResult } from "../../actions";

type Props = {
  assignmentId: number;
  cycleName: string;
  rateeName: string;
  kind: "self" | "peer";
  readOnly: boolean;
  submitted: boolean;
  initialAnswers: Record<number, 0 | 1>;
  initialComments: { free1: string; free2: string };
};

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

const FREE_TAB = SECTIONS.length; // 区分の後ろに自由記述

/** Server Action の呼び出し。通信の失敗も結果として返す（画面を止めない）。 */
async function call(fn: () => Promise<R360ActionResult>): Promise<R360ActionResult> {
  try {
    return await fn();
  } catch {
    return { ok: false, error: "通信できませんでした" };
  }
}

export function AnswerClient(p: Props) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<number, 0 | 1>>(p.initialAnswers);
  const [comments, setComments] = useState(p.initialComments);
  const [tab, setTab] = useState(() => {
    // 最初の未回答がある区分から始める
    const firstMissing = QUESTIONS.find((q) => p.initialAnswers[q.no] === undefined);
    return firstMissing ? firstMissing.section - 1 : FREE_TAB;
  });
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [submitting, setSubmitting] = useState(false);
  const savedComments = useRef(p.initialComments);
  const topRef = useRef<HTMLDivElement>(null);

  const answered = useMemo(() => Object.keys(answers).length, [answers]);
  const complete = answered === QUESTION_COUNT;
  const perSection = useMemo(
    () => SECTIONS.map((s) => QUESTIONS.filter((q) => q.section === s.no && answers[q.no] !== undefined).length),
    [answers],
  );

  const choose = useCallback(
    async (no: number, value: 0 | 1) => {
      if (p.readOnly) return;
      const before = answers[no];
      if (before === value) return;
      setAnswers((a) => ({ ...a, [no]: value }));
      setSave({ kind: "saving" });
      const r = await call(() => saveR360Answer(p.assignmentId, no, value));
      if (r.ok) {
        setSave({ kind: "saved" });
      } else {
        setAnswers((a) => {
          const next = { ...a };
          if (before === undefined) delete next[no];
          else next[no] = before;
          return next;
        });
        setSave({ kind: "error", message: `No.${no} を保存できませんでした（${r.error}）` });
      }
    },
    [answers, p.assignmentId, p.readOnly],
  );

  const saveComments = useCallback(async () => {
    if (p.readOnly) return true;
    if (comments.free1 === savedComments.current.free1 && comments.free2 === savedComments.current.free2) return true;
    setSave({ kind: "saving" });
    const r = await call(() => saveR360Comments(p.assignmentId, comments.free1, comments.free2));
    if (r.ok) {
      savedComments.current = comments;
      setSave({ kind: "saved" });
      return true;
    }
    setSave({ kind: "error", message: `自由記述を保存できませんでした（${r.error}）` });
    return false;
  }, [comments, p.assignmentId, p.readOnly]);

  const go = (t: number) => {
    setTab(t);
    topRef.current?.scrollIntoView({ block: "start" });
  };

  const submit = async () => {
    if (!complete || p.readOnly) return;
    if (!(await saveComments())) return;
    if (!window.confirm("提出します。提出した後は回答を変えられません。よろしいですか？")) return;
    setSubmitting(true);
    const r = await call(() => submitR360(p.assignmentId));
    setSubmitting(false);
    if (!r.ok) {
      setSave({ kind: "error", message: `提出できませんでした（${r.error}）` });
      return;
    }
    router.refresh();
  };

  const section = tab < FREE_TAB ? SECTIONS[tab] : null;
  const pct = Math.round((answered / QUESTION_COUNT) * 100);

  return (
    <div className="max-w-4xl">
      <div ref={topRef} className="mb-6 scroll-mt-8">
        <Link href="/360" className="mb-3 inline-flex items-center gap-1 text-sm text-muted">
          <ArrowLeft size={14} aria-hidden />
          360評価
        </Link>
        <div className="eyebrow mb-2">
          {p.cycleName}・{p.kind === "self" ? "自己評価" : "相手の評価"}
        </div>
        <h2>{p.kind === "self" ? "自分について答える" : `${p.rateeName} さんについて答える`}</h2>
        <p className="mt-2 text-muted">
          <Budoux>直近半年、その行動ができていれば「はい」、できていない・できていないことがあれば「いいえ」。迷ったら「はいの目安」を見てください。</Budoux>
        </p>
        {p.submitted ? (
          <p className="notice notice-success mt-3 flex items-center gap-2">
            <CheckCircle size={18} weight="bold" aria-hidden />
            提出済みです。回答は読むだけです。
          </p>
        ) : p.readOnly ? (
          <p className="notice mt-3 flex items-center gap-2">
            <LockSimple size={18} aria-hidden />
            この期は締め切られました。回答は読むだけです。
          </p>
        ) : null}
      </div>

      <div className="sticky top-0 z-10 mb-6 flex flex-col gap-3 bg-bg py-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="tabular-nums text-sm font-semibold">
            {answered} / {QUESTION_COUNT} 回答
          </span>
          <span className="flex-1" />
          <SaveIndicator state={save} readOnly={p.readOnly} />
        </div>
        <div className="r360-track" role="progressbar" aria-label="回答した数" aria-valuemin={0} aria-valuemax={QUESTION_COUNT} aria-valuenow={answered}>
          <div className="r360-fill r360-peer" style={{ width: `${pct}%` }} />
        </div>
        <div className="tabs r360-tabs" role="tablist" aria-label="区分">
          {SECTIONS.map((s, i) => (
            <button key={s.no} type="button" role="tab" aria-selected={tab === i} className="tab" onClick={() => go(i)}>
              {perSection[i] === s.count ? <Check size={14} weight="bold" aria-hidden /> : null}
              {s.roman}. {s.title}
              <span className="tabular-nums text-xs text-muted">
                {perSection[i]}/{s.count}
              </span>
            </button>
          ))}
          <button type="button" role="tab" aria-selected={tab === FREE_TAB} className="tab" onClick={() => go(FREE_TAB)}>
            自由記述・提出
          </button>
        </div>
      </div>

      {section ? (
        <section aria-label={section.title}>
          <h3 className="mb-4">
            {section.roman}. {section.title}
            <span className="tabular-nums ml-2 text-sm font-normal text-muted">{section.count}問</span>
          </h3>
          <ol className="flex flex-col gap-3">
            {QUESTIONS.filter((q) => q.section === section.no).map((q) => {
              const v = answers[q.no];
              return (
                <li key={q.no} id={`q${q.no}`} className="rounded-[var(--r)] bg-surface p-4">
                  <div className="tabular-nums text-xs text-muted">No.{q.no}</div>
                  <p className="mt-1 font-display text-lg font-semibold">
                    <Budoux>{q.question}</Budoux>
                  </p>
                  <p className="mt-2 text-sm">
                    <span className="eyebrow mr-2">はいの目安</span>
                    <Budoux>{q.criterion}</Budoux>
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`No.${q.no} の回答`}>
                    <button type="button" className="r360-yn" aria-pressed={v === 1} disabled={p.readOnly} onClick={() => choose(q.no, 1)}>
                      <Check size={20} weight="bold" aria-hidden />
                      はい
                    </button>
                    <button type="button" className="r360-yn" aria-pressed={v === 0} disabled={p.readOnly} onClick={() => choose(q.no, 0)}>
                      <X size={20} weight="bold" aria-hidden />
                      いいえ
                    </button>
                  </div>
                  <details className="mt-3">
                    <summary className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted">
                      <CaretDown size={14} aria-hidden />
                      観察のポイント
                    </summary>
                    <p className="mt-2 text-sm text-muted">
                      <Budoux>{q.observation}</Budoux>
                    </p>
                  </details>
                </li>
              );
            })}
          </ol>
          <div className="mt-6 flex flex-wrap justify-between gap-3">
            {tab > 0 ? (
              <button type="button" className="btn btn-secondary" onClick={() => go(tab - 1)}>
                <ArrowLeft size={16} aria-hidden />
                {SECTIONS[tab - 1].roman}. {SECTIONS[tab - 1].title}
              </button>
            ) : (
              <span />
            )}
            <button type="button" className="btn btn-primary" onClick={() => go(tab + 1)}>
              {tab + 1 < FREE_TAB ? `${SECTIONS[tab + 1].roman}. ${SECTIONS[tab + 1].title}` : "自由記述・提出"}
              <ArrowRight size={16} aria-hidden />
            </button>
          </div>
        </section>
      ) : (
        <section aria-label="自由記述と提出" className="flex flex-col gap-4">
          <h3>自由記述</h3>
          <p className="text-sm text-muted">
            <Budoux>任意です。結果には書いた人の名前を出しません。</Budoux>
          </p>
          {([1, 2] as const).map((n) => {
            const key = n === 1 ? "free1" : "free2";
            return (
              <label key={n} className="flex flex-col gap-2">
                <span className="field-label">{FREE_TEXT_PROMPTS[n - 1]}</span>
                <textarea
                  className="input min-h-28"
                  value={comments[key]}
                  readOnly={p.readOnly}
                  maxLength={2000}
                  onChange={(e) => setComments((c) => ({ ...c, [key]: e.target.value }))}
                  onBlur={() => void saveComments()}
                />
              </label>
            );
          })}
          {!p.readOnly ? (
            <div className="card flex flex-col gap-3">
              <h4>提出</h4>
              <p className="text-sm">
                <Budoux>
                  {complete
                    ? "111 問すべてに答えました。提出すると回答は変えられません。"
                    : `まだ ${QUESTION_COUNT - answered} 問が未回答です。すべて答えると提出できます。`}
                </Budoux>
              </p>
              {!complete ? (
                <div className="flex flex-wrap gap-2">
                  {SECTIONS.map((s, i) =>
                    perSection[i] < s.count ? (
                      <button key={s.no} type="button" className="btn btn-accent btn-sm" onClick={() => go(i)}>
                        {s.roman}. {s.title}（残り {s.count - perSection[i]}）
                      </button>
                    ) : null,
                  )}
                </div>
              ) : null}
              <div>
                <button type="button" className="btn btn-primary" disabled={!complete || submitting} onClick={submit}>
                  <PaperPlaneTilt size={16} aria-hidden />
                  {submitting ? "提出しています…" : "提出する"}
                </button>
              </div>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}

function SaveIndicator({ state, readOnly }: { state: SaveState; readOnly: boolean }) {
  if (readOnly) return null;
  if (state.kind === "idle") return <span className="text-xs text-muted">押すたびに保存されます</span>;
  if (state.kind === "saving") return <span className="text-xs text-muted">保存しています…</span>;
  if (state.kind === "saved")
    return (
      <span className="flex items-center gap-1 text-xs text-muted">
        <CloudCheck size={14} aria-hidden />
        保存しました
      </span>
    );
  return (
    <span className="flex items-center gap-1 text-xs text-error" role="alert">
      <WarningCircle size={14} aria-hidden />
      {state.message}
    </span>
  );
}
