/**
 * /360/answer/[assignmentId] 360度評価の回答。開けるのは評価者本人だけ（管理者でも他人の回答は開けない。lib/authz の r360.answer）。
 * AUTH_MODE=open は本人確認が無いので割り当てを読まずに案内だけ。提出後・締め後は読むだけ。
 */
import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { LockSimple } from "@phosphor-icons/react/dist/ssr";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireActorPage } from "@/lib/session";
import { canAnswerR360, showR360Nav } from "@/lib/talent/access";
import { assignmentAnswers, assignmentComments, getAssignment } from "@/lib/r360/data";
import { AnswerClient } from "./AnswerClient";

export const metadata: Metadata = { title: "360評価の回答 | 職制ハブ" };

export default async function R360AnswerPage({ params }: { params: Promise<{ assignmentId: string }> }) {
  const actor = await requireActorPage();
  // R360_AUDIENCE=admin（運用テスト中）は管理者以外にページごと出さない（lib/r360/audience.ts）
  if (!showR360Nav(actor)) notFound();
  if (!canAnswerR360(actor, actor.id)) {
    return (
      <>
        <PageHeader eyebrow="360" title="360評価の回答" />
        <EmptyState
          icon={<LockSimple size={32} />}
          title="試験公開中は 360評価に答えられません"
          description="本人確認の無い公開のため、回答は閉じています。ログインのある公開に切り替わると開きます。"
        />
      </>
    );
  }
  const raw = (await params).assignmentId;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const a = await getAssignment(Number(raw));
  if (!a) notFound();
  if (!canAnswerR360(actor, a.raterId)) forbidden();
  const [rows, comments] = await Promise.all([assignmentAnswers(a.id), assignmentComments(a.id)]);
  const initial: Record<number, 0 | 1> = {};
  for (const r of rows) initial[r.questionNo] = r.value === 1 ? 1 : 0;
  return (
    <AnswerClient
      assignmentId={a.id}
      cycleName={a.cycleName}
      rateeName={a.rateeName}
      kind={a.kind}
      readOnly={a.submittedAt !== null || a.cycleStatus !== "open"}
      submitted={a.submittedAt !== null}
      initialAnswers={initial}
      initialComments={comments}
    />
  );
}
