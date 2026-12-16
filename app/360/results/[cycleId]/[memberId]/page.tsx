/**
 * /360/results/[cycleId]/[memberId] 360度評価の結果：点数（自己評価・他者評価の平均・差・区分ごと）だけ。設問ごとの内訳と自由記述は無い。
 * 締めた期を見られるのは talent.viewDetail と同じ人（lib/authz の r360.viewResult：本人・管理者・三人組の上長・職制長（部下だけ））。
 * 回答中の期は本人だけ（他者評価は締めた後に出す）。それ以外と AUTH_MODE=open は 403。見られないときは結果を DB から読まない。
 */
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import { PageHeader } from "@/components/ui";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { requireActorPage } from "@/lib/session";
import { canViewR360 } from "@/lib/talent/access";
import { pageHandleOf } from "@/lib/talent/queries";
import { cyclesWithResultsFor, getCycle, isCyclePerson, loadResults } from "@/lib/r360/data";
import { CycleBadge, ScoreFacts, SectionBars } from "../../../_components/ResultBlocks";

export const metadata: Metadata = { title: "360度評価の結果 | 職制ハブ" };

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
  const self = actor.id === memberId;
  const cycle = await getCycle(cycleId);
  if (!cycle || cycle.status === "draft" || !(await isCyclePerson(cycleId, memberId))) notFound();
  // 回答中の期は本人だけ（上長・職制長・管理者にも途中の結果は出さない）
  if (cycle.status !== "closed" && !self) forbidden();

  const [r, cycles, handle] = await Promise.all([
    loadResults(cycleId, memberId),
    cyclesWithResultsFor(memberId, { includeOpen: self }),
    pageHandleOf(memberId),
  ]);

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
        title={`${subject.name} の 360度評価`}
        description="集計に入るのは提出済みの回答だけです。出すのは点数だけで、誰がどう答えたかは出しません。他者評価は期を締めた後に出ます。"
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
      </div>
    </>
  );
}
