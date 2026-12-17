/**
 * /goals/[memberId] その人の目標シート（?period= の期。無ければ今の期）。見られるのは本人・オーナー・上長ライン（lib/authz の goal.view。talent.viewDetail と同じ人）。
 * GOAL_AUDIENCE=admin（運用テスト中）は管理者とオーナーにだけ開く。見られない人は 403。知らない ?period= は 404（今の期に黙って戻さない）。
 * 締めた期は誰も書けない（GoalSheet が入力欄を出さず、保存もサーバで断る）。
 */
import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireActorPage } from "@/lib/session";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { goalAccess, goalPageOpen } from "@/lib/goals/access";
import { resolveGoalPeriod } from "@/lib/goals/data";
import { GoalSheet } from "../_components/GoalSheet";

export const metadata: Metadata = { title: "目標シート | 職制ハブ" };

export default async function GoalSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ memberId: string }>;
  searchParams: Promise<{ period?: string | string[] }>;
}) {
  const actor = await requireActorPage();
  if (!goalPageOpen(actor)) notFound();
  const { memberId: raw } = await params;
  if (!/^[1-9]\d{0,8}$/.test(raw)) notFound();
  const [subject] = await loadMemberRefs([Number(raw)]);
  if (!subject || subject.archived) notFound();
  const access = goalAccess(actor, subject.ref);
  if (!access.view) forbidden();
  const { choice } = await resolveGoalPeriod((await searchParams).period);
  if (choice.kind === "invalid") notFound();
  if (choice.kind === "none") {
    return (
      <>
        <PageHeader eyebrow="GOAL SHEET" title="目標シート" />
        <EmptyState title="今の期が決まっていません" description="期が決まると、その期の目標シートを書けるようになります。" />
      </>
    );
  }
  return <GoalSheet viewer={actor} subject={{ id: subject.id, ref: subject.ref }} access={access} period={choice.period} />;
}
