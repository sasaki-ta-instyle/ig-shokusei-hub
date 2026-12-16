/**
 * 人のページ（spec §5 `/<handle>`）。handle = メールの @ より前（lib/talent/handle.ts）。
 * 在籍中のメンバーにちょうど 1 人一致したときだけ開く（0 人・2 人以上は 404）。中身は PersonPage。
 */
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireActorPage } from "@/lib/session";
import { findMemberIdByHandle } from "@/lib/talent/queries";
import { PersonPage } from "./_components/PersonPage";

export const metadata: Metadata = { title: "メンバー | 職制ハブ" };

export default async function HandlePage({ params }: { params: Promise<{ handle: string }> }) {
  const actor = await requireActorPage();
  const { handle } = await params;
  const memberId = await findMemberIdByHandle(decodeURIComponent(handle).toLowerCase());
  if (memberId === null) notFound();
  // オーナーのトップはメンバー一覧（自分のページは持たない）
  if (actor.isOwner && memberId === actor.id) redirect("/people");
  return <PersonPage viewer={actor} memberId={memberId} />;
}
