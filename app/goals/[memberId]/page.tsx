/**
 * /goals/[memberId] その人の今の期の目標シート。見られるのは本人・オーナー・上長ライン（lib/authz の goal.view。talent.viewDetail と同じ人）。
 * GOAL_AUDIENCE=admin（運用テスト中）は管理者とオーナーにだけ開く。見られない人は 403。
 */
import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireActorPage } from "@/lib/session";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { goalAccess, goalPageOpen } from "@/lib/goals/access";
import { getCurrentGoalPeriod } from "@/lib/goals/data";
import { GoalSheet } from "../_components/GoalSheet";

export const metadata: Metadata = { title: "目標シート | 職制ハブ" };

export default async function GoalSheetPage({ params }: { params: Promise<{ memberId: string }> }) {
  const actor = await requireActorPage();
  if (!goalPageOpen(actor)) notFound();
  const { memberId: raw } = await params;
  if (!/^[1-9]\d{0,8}$/.test(raw)) notFound();
  const [subject] = await loadMemberRefs([Number(raw)]);
  if (!subject || subject.archived) notFound();
  const access = goalAccess(actor, subject.ref);
  if (!access.view) forbidden();
  const period = await getCurrentGoalPeriod();
  if (!period) {
    return (
      <>
        <PageHeader eyebrow="GOAL SHEET" title="目標シート" />
        <EmptyState title="今の期が決まっていません" description="期が決まると、その期の目標シートを書けるようになります。" />
      </>
    );
  }
  return <GoalSheet viewer={actor} subject={{ id: subject.id, ref: subject.ref }} access={access} period={period} />;
}
