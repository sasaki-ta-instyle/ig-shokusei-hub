/**
 * ホーム（spec §5 `/`）。オーナーはメンバー一覧（/people）へ送る。それ以外は自分のページ（/<handle>）があればそこへ送る。handle が無い人（メール未登録など）はここで同じページを出す。
 */
import { redirect } from "next/navigation";
import { requireActorPage } from "@/lib/session";
import { pageHandleOf } from "@/lib/talent/queries";
import { PersonPage } from "./[handle]/_components/PersonPage";

export default async function HomePage() {
  const actor = await requireActorPage();
  if (actor.isOwner) redirect("/people");
  const handle = await pageHandleOf(actor.id);
  if (handle) redirect(`/${handle}`);
  return <PersonPage viewer={actor} memberId={actor.id} />;
}
