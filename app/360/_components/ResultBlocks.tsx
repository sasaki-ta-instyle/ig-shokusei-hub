/**
 * 360度評価の結果の部品（サーバ部品）。人のページの「360度評価」と結果ページ（/360/results/…）の両方で使う。
 * 渡すのは lib/r360/data の loadResults の結果だけ（呼ぶ側で canViewR360 を確かめてから読む）。
 * 出すのは点数（自己評価・他者評価の平均・差・区分ごと）だけ。回答中の期は他者評価を伏せる（peerWithheld）。
 */
import { Badge } from "@/components/ui";
import type { R360CycleStatus } from "@/db/schema";
import type { R360Results } from "@/lib/r360/data";
import { MAX_SCORE, SECTIONS } from "@/lib/r360/questions";
import { round1 } from "@/lib/r360/score";

export const CYCLE_STATUS_LABEL: Record<R360CycleStatus, { label: string; tone: "default" | "info" | "success" }> = {
  draft: { label: "下書き", tone: "default" },
  open: { label: "回答中", tone: "info" },
  closed: { label: "締め", tone: "success" },
};

export function CycleBadge({ status }: { status: R360CycleStatus }) {
  const s = CYCLE_STATUS_LABEL[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export const fmt1 = (n: number | null) => (n === null ? "—" : round1(n).toFixed(1));

/** 自己評価・他者評価の平均・差。 */
export function ScoreFacts({ r }: { r: R360Results }) {
  const s = r.summary;
  const diff = s.selfScore === null || s.peerAverage === null ? null : round1(s.peerAverage - s.selfScore);
  return (
    <div className="grid grid-cols-3 gap-3">
      <Fact label="自己評価" value={s.selfScore === null ? "—" : String(s.selfScore)} max sub={r.selfSubmitted ? "提出済み" : "本人が未提出"} />
      <Fact
        label="他者評価の平均"
        value={fmt1(s.peerAverage)}
        max
        sub={r.peerWithheld ? "期を締めた後に出ます" : `${s.peerCount} 人が提出（${r.peerAssigned} 人中）`}
      />
      <Fact
        label="差（他者 − 自己）"
        value={diff === null ? "—" : `${diff > 0 ? "+" : ""}${diff.toFixed(1)}`}
        sub="マイナスは自己評価が高め"
      />
    </div>
  );
}

function Fact({ label, value, sub, max }: { label: string; value: string; sub: string; max?: boolean }) {
  return (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 font-display">
        <span className="tabular-nums text-2xl font-semibold">{value}</span>
        {max ? <span className="tabular-nums ml-1 text-sm text-muted">/ {MAX_SCORE}</span> : null}
      </div>
      <div className="mt-1 text-xs text-muted">{sub}</div>
    </div>
  );
}

/** 区分ごとの棒（自己評価と他者評価の平均を並べる）。 */
export function SectionBars({ r }: { r: R360Results }) {
  return (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h4 className="text-sm font-semibold">区分ごと</h4>
        <div className="flex items-center gap-4 text-xs text-muted">
          <span className="flex items-center gap-2">
            <i className="r360-swatch r360-self" aria-hidden />
            自己評価
          </span>
          <span className="flex items-center gap-2">
            <i className="r360-swatch r360-peer" aria-hidden />
            他者評価の平均
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        {r.summary.sections.map((sec, i) => (
          <div key={sec.no} className="grid grid-cols-[200px_1fr] items-center gap-4">
            <span className="text-sm">
              {SECTIONS[i].roman}. {SECTIONS[i].title}
            </span>
            <div className="flex flex-col gap-1">
              <Bar value={sec.self} max={sec.max} kind="self" />
              <Bar value={sec.peerAverage} max={sec.max} kind="peer" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Bar({ value, max, kind }: { value: number | null; max: number; kind: "self" | "peer" }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="grid grid-cols-[1fr_72px] items-center gap-3">
      <div className="r360-track" aria-hidden>
        <div className={`r360-fill r360-${kind}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="num text-xs">
        {kind === "self" ? (value === null ? "—" : value) : fmt1(value)} / {max}
      </span>
    </div>
  );
}
