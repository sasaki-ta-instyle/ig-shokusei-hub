/**
 * ホーム（spec §5 `/`）。オーナーはメンバー一覧（/people）へ送る。それ以外は自分のページ（/<handle>）があればそこへ送る。handle が無い人（メール未登録など）はここで同じページを出す。
 * 外部の人（spec §3「外部」）は人のページを持たず、ここで ExternalHome（関わるプロジェクトと自分の担当タスクだけ。お金・時間・ログ・承認のタイルなし）を出す。
 */
import { redirect } from "next/navigation";
import { requireActorPage } from "@/lib/session";
import { pageHandleOf } from "@/lib/talent/queries";
import { PersonPage } from "./[handle]/_components/PersonPage";
import type { Actor } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import { loadExternalCompany, loadExternalProjects, loadExternalScope } from "@/lib/external-data";
import { ExternalHome } from "./_components/external/ExternalViews";

export default async function HomePage() {
  const actor = await requireActorPage({ allowExternal: true });
  if (actor.isExternal) return <ExternalHomePage actor={actor} />;
  if (actor.isOwner) redirect("/people");
  const handle = await pageHandleOf(actor.id);
  if (handle) redirect(`/${handle}`);
  return <PersonPage viewer={actor} memberId={actor.id} />;
}

async function ExternalHomePage({ actor }: { actor: Actor }) {
  const [projects, scope] = await Promise.all([loadExternalProjects(actor), loadExternalScope(actor)]);
  const companies = (await Promise.all(scope.companies.map((c) => loadExternalCompany(actor, c.id)))).filter((c) => c !== null);
  const myTasks = projects.flatMap((p) =>
    p.tasks.filter((t) => t.assignee?.id === actor.id).map((t) => ({ ...t, projectName: p.name, projectId: p.id })),
  );
  return <ExternalHome name={actor.name} projects={projects} companies={companies} myTasks={myTasks} today={todayIso()} />;
}
