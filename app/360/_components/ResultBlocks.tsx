/**
 * 360度評価の結果の部品（サーバ部品）。人のページの「360評価」と結果ページ（/360/results/…）の両方で使う。
 * 渡すのは lib/r360/data の loadResults の結果だけ（呼ぶ側で canViewR360 を確かめてから読む）。
 * 誰か分からない他者が MIN_PEERS_FOR_DETAIL 人未満のときは設問ごとの内訳（気づきにくいところ）と他者の自由記述を出さない（誰が何と答えたか分からないように）。
 * 回答中の期は、管理者以外には他者評価を出さない（peerWithheld）。
 */
import { BookOpen, Eye } from "@phosphor-icons/react/dist/ssr";
import { Badge, Budoux, Table, Td, Th } from "@/components/ui";
import type { R360CycleStatus } from "@/db/schema";
import type { R360Results } from "@/lib/r360/data";
import { MAX_SCORE, QUESTIONS, SECTIONS } from "@/lib/r360/questions";
import { MIN_PEERS_FOR_DETAIL, round1 } from "@/lib/r360/score";

export const CYCLE_STATUS_LABEL: Record<R360CycleStatus, { label: string; tone: "default" | "info" | "success" }> = {
  draft: { label: "下書き", tone: "default" },
  open: { label: "回答中", tone: "info" },
  closed: { label: "締め", tone: "success" },
};

export function CycleBadge({ status }: { status: R360CycleStatus }) {
  const s = CYCLE_STATUS_LABEL[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/** 内訳を伏せているときの説明。見ている人自身の回答は数えない（自分の分を引けば残りの人の答えが分かるため）。 */
export function peerDetailHiddenText(peerCount: number): string {
  return `他者の回答は ${peerCount} 人分です。誰が何と答えたか分からないよう、設問ごとの内訳と他者の自由記述は出していません（見ている人自身の回答を除いて、他者が ${MIN_PEERS_FOR_DETAIL} 人以上のときに出ます）。`;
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

/** 気づきにくいところ（本人は「はい」、他者の過半数が「いいえ」）と攻略本。 */
export function BlindSpots({ r }: { r: R360Results }) {
  const s = r.summary;
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <Eye size={20} aria-hidden />
        <h4 className="text-sm font-semibold">気づきにくいところ</h4>
        {!s.peerDetailHidden && s.selfScore !== null && s.peerCount > 0 ? <span className="tabular-nums text-xs text-muted">{s.blindSpots.length} 問</span> : null}
      </div>
      <p className="mb-2 text-xs text-muted">
        <Budoux>本人は「はい」、他者の過半数が「いいえ」と答えた設問です。攻略本は伸ばすための手がかりです。</Budoux>
      </p>
      {r.peerWithheld ? (
        <p className="notice">他者評価は期を締めた後に出ます。</p>
      ) : s.peerDetailHidden ? (
        <p className="notice">
          <Budoux>{peerDetailHiddenText(s.peerCount)}</Budoux>
        </p>
      ) : s.selfScore === null || s.peerCount === 0 ? (
        <p className="notice">本人と他者の両方が提出すると出ます。</p>
      ) : s.blindSpots.length === 0 ? (
        <p className="notice">該当する設問はありません。</p>
      ) : (
        <Table
          dense
          head={
            <tr>
              <Th className="w-12">No.</Th>
              <Th>設問</Th>
              <Th num className="w-24 whitespace-nowrap">他者のはい</Th>
              <Th>攻略本</Th>
            </tr>
          }
        >
          {s.blindSpots.map((no) => {
            const q = QUESTIONS[no - 1];
            return (
              <tr key={no}>
                <Td num>{no}</Td>
                <Td>
                  <Budoux>{q.question}</Budoux>
                </Td>
                <Td num>
                  {s.perQuestion[no - 1].peerYes} / {s.peerCount}
                </Td>
                <Td>
                  {q.book === "—" ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <span className="flex items-start gap-2">
                      <BookOpen size={16} className="mt-1 shrink-0" aria-hidden />
                      <Budoux>{q.book}</Budoux>
                    </span>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}
