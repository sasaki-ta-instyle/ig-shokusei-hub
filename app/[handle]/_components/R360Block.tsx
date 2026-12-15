/**
 * 人のページのタレント欄の「360評価」（結果がある一番新しい期）。点数・区分ごと・気づきにくいところと攻略本、結果ページへのリンク。
 * PersonPage が canViewR360（talent.viewDetail と同じ範囲）を確かめてから、読んだ結果だけを渡す。
 */
import Link from "next/link";
import { ArrowRight } from "@phosphor-icons/react/dist/ssr";
import type { R360Cycle, R360Results } from "@/lib/r360/data";
import { BlindSpots, CycleBadge, ScoreFacts, SectionBars } from "@/app/360/_components/ResultBlocks";

export function R360Block({ memberId, latest }: { memberId: number; latest: { cycle: R360Cycle; results: R360Results } | null }) {
  return (
    <div className="mt-6" aria-label="360評価">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h4 className="text-sm font-semibold">360評価</h4>
        {latest ? (
          <>
            <span className="text-sm text-muted">
              {latest.cycle.name}（{latest.cycle.periodKey}）
            </span>
            <CycleBadge status={latest.cycle.status} />
            {latest.cycle.status === "open" ? (
              <span className="text-xs text-muted">{latest.results.peerWithheld ? "回答中のため他者評価は締めた後に出ます" : "回答中のため途中の集計です"}</span>
            ) : null}
            <span className="flex-1" />
            <Link href={`/360/results/${latest.cycle.id}/${memberId}`} className="btn btn-secondary btn-sm">
              設問ごと・自由記述を見る
              <ArrowRight size={16} aria-hidden />
            </Link>
          </>
        ) : null}
      </div>
      {latest ? (
        <div className="flex flex-col gap-4">
          <ScoreFacts r={latest.results} />
          <SectionBars r={latest.results} />
          <BlindSpots r={latest.results} />
        </div>
      ) : (
        <p className="text-sm text-muted">まだ結果はありません</p>
      )}
    </div>
  );
}
