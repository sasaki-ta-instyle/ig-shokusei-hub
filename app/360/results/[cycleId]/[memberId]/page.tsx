/**
 * /360/results/[cycleId]/[memberId] 360度評価の結果（全部）：点数・区分ごと・気づきにくいところ・自由記述・設問ごとの表。
 * 見られるのは talent.viewDetail と同じ人（lib/authz の r360.viewResult：本人・管理者・三人組の上長・職制長（部下だけ））。
 * それ以外と AUTH_MODE=open は 403。見られないときは結果を DB から読まない。評価者の名前はどこにも出さない。
 * 回答中の期は管理者以外に他者評価を出さない。見ている人自身が評価者なら、その分を除いて内訳を出すか決める（lib/r360/score）。
 */
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import { Budoux, PageHeader, Table, Td, Th } from "@/components/ui";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { requireActorPage } from "@/lib/session";
import { canViewR360, r360ViewerOf } from "@/lib/talent/access";
import { pageHandleOf } from "@/lib/talent/queries";
import { cyclesWithResultsFor, getCycle, isCyclePerson, loadResults } from "@/lib/r360/data";
import { FREE_TEXT_PROMPTS, QUESTIONS, SECTIONS } from "@/lib/r360/questions";
import { BlindSpots, CycleBadge, peerDetailHiddenText, ScoreFacts, SectionBars } from "../../../_components/ResultBlocks";

export const metadata: Metadata = { title: "360評価の結果 | 職制ハブ" };

const ID = /^\d{1,9}$/;

export default async function R360ResultsPage({ params }: { params: Promise<{ cycleId: string; memberId: string }> }) {
  const actor = await requireActorPage();
  const p = await params;
  if (!ID.test(p.cycleId) || !ID.test(p.memberId)) notFound();
  const cycleId = Number(p.cycleId);
  const memberId = Number(p.memberId);
  const [subject] = await loadMemberRefs([memberId]);
  if (!subject) notFound();
  if (!canViewR360(actor, subject.ref)) forbidden();
  const cycle = await getCycle(cycleId);
  if (!cycle || cycle.status === "draft" || !(await isCyclePerson(cycleId, memberId))) notFound();

  const [r, cycles, handle] = await Promise.all([loadResults(cycleId, memberId, r360ViewerOf(actor)), cyclesWithResultsFor(memberId), pageHandleOf(memberId)]);
  const s = r.summary;
  const blind = new Set(s.blindSpots);

  return (
    <>
      {handle ? (
        <Link href={`/${handle}`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted">
          <ArrowLeft size={14} aria-hidden />
          {subject.name} のページ
        </Link>
      ) : null}
      <PageHeader
        eyebrow={`360・${cycle.name}（${cycle.periodKey}）`}
        title={`${subject.name} の 360評価`}
        description="集計に入るのは提出済みの回答だけです。他者の回答は人数だけを出し、誰がどう答えたかは出しません。"
        actions={<CycleBadge status={cycle.status} />}
      />

      {cycles.length > 1 ? (
        <nav className="mb-6 flex flex-wrap items-center gap-2 text-sm" aria-label="期">
          <span className="text-muted">ほかの期：</span>
          {cycles.map((c) =>
            c.id === cycle.id ? (
              <span key={c.id} className="font-semibold">
                {c.name}
              </span>
            ) : (
              <Link key={c.id} href={`/360/results/${c.id}/${memberId}`}>
                {c.name}
              </Link>
            ),
          )}
        </nav>
      ) : null}

      <div className="flex flex-col gap-6">
        <ScoreFacts r={r} />
        <SectionBars r={r} />
        <BlindSpots r={r} />

        <section aria-label="自由記述">
          <h3 className="mb-3">自由記述</h3>
          <div className="grid grid-cols-2 gap-3">
            {([0, 1] as const).map((i) => {
              const list = i === 0 ? r.peerComments.free1 : r.peerComments.free2;
              const self = r.selfComments ? (i === 0 ? r.selfComments.free1 : r.selfComments.free2) : "";
              return (
                <div key={i} className="rounded-[var(--r)] bg-surface p-4">
                  <h4 className="mb-2 text-sm font-semibold">{FREE_TEXT_PROMPTS[i]}</h4>
                  <div className="eyebrow mb-1">他者から（{list.length} 件）</div>
                  {r.peerWithheld ? (
                    <p className="text-sm text-muted">期を締めた後に出ます</p>
                  ) : s.peerDetailHidden ? (
                    <p className="text-sm text-muted">
                      <Budoux>{peerDetailHiddenText(s.peerCount)}</Budoux>
                    </p>
                  ) : list.length === 0 ? (
                    <p className="text-sm text-muted">まだありません</p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {list.map((c, j) => (
                        <li key={j} className="whitespace-pre-wrap rounded-[var(--r-sm)] bg-surface-2 px-3 py-2 text-sm">
                          {c}
                        </li>
                      ))}
                    </ul>
                  )}
                  {self ? (
                    <>
                      <div className="eyebrow mb-1 mt-3">本人の記入</div>
                      <p className="whitespace-pre-wrap rounded-[var(--r-sm)] bg-surface-2 px-3 py-2 text-sm">{self}</p>
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>

        <section aria-label="設問ごと">
          <h3 className="mb-1">設問ごと</h3>
          <p className="mb-3 text-xs text-muted">
            <Budoux>
              マーカーは気づきにくいところ。他者のはいの数は、期を締めた後、見ている人自身の回答を除いて他者が 2 人以上提出しているときだけ出します。
            </Budoux>
          </p>
          <div className="flex flex-col gap-4">
            {SECTIONS.map((sec) => (
              <div key={sec.no}>
                <h4 className="mb-2 text-sm font-semibold">
                  {sec.roman}. {sec.title}
                </h4>
                <Table
                  dense
                  head={
                    <tr>
                      <Th className="w-12">No.</Th>
                      <Th>設問</Th>
                      <Th className="w-20">本人</Th>
                      <Th num className="w-24 whitespace-nowrap">他者のはい</Th>
                    </tr>
                  }
                >
                  {QUESTIONS.filter((q) => q.section === sec.no).map((q) => {
                    const pq = s.perQuestion[q.no - 1];
                    return (
                      <tr key={q.no}>
                        <Td num>{q.no}</Td>
                        <Td>{blind.has(q.no) ? <mark>{q.question}</mark> : <Budoux>{q.question}</Budoux>}</Td>
                        <Td className={pq.self === 1 ? "font-semibold" : "text-muted"}>{pq.self === null ? "—" : pq.self === 1 ? "はい" : "いいえ"}</Td>
                        <Td num>{pq.peerYes === null || s.peerCount === 0 ? "—" : `${pq.peerYes} / ${s.peerCount}`}</Td>
                      </tr>
                    );
                  })}
                </Table>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
