/**
 * /goals 目標シート：上に、自分が見られるほかの人（上長ライン・職制長・管理者）の今の期の一覧（未記入 / 記入中と更新日）、
 * その下に自分の今の期のシート。オーナーは自分のシートを持たず、一覧だけ（ふだんは人のページから開く）。
 * GOAL_AUDIENCE=admin（運用テスト中）は管理者とオーナーにだけ開く（lib/goals/audience.ts）。AUTH_MODE=open は案内だけを出す。
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LockSimple } from "@phosphor-icons/react/dist/ssr";
import { Badge, ButtonLink, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { requireActorPage } from "@/lib/session";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { formatDateTime } from "@/lib/format";
import { getAuthMode } from "@/lib/auth-mode";
import { goalAccess, goalPageOpen } from "@/lib/goals/access";
import { getCurrentGoalPeriod, loadGoalSheetStatuses } from "@/lib/goals/data";
import { loadPeople } from "@/lib/talent/queries";
import { GoalSheet } from "./_components/GoalSheet";

export const metadata: Metadata = { title: "目標シート | 職制ハブ" };

export default async function GoalsPage() {
  const actor = await requireActorPage();
  if (!goalPageOpen(actor)) notFound();
  const header = (description?: string) => <PageHeader eyebrow="GOAL SHEET" title="目標シート" description={description} />;

  if (getAuthMode() === "open") {
    return (
      <>
        {header()}
        <EmptyState
          icon={<LockSimple size={32} />}
          title="試験公開中は目標シートを開けません"
          description="今は「表示する人」を選ぶだけで誰としても開ける状態（本人確認なし）のため、目標シートは閉じています。ログインのある公開に切り替わると開きます。"
        />
      </>
    );
  }

  const period = await getCurrentGoalPeriod();
  if (!period) {
    return (
      <>
        {header()}
        <EmptyState title="今の期が決まっていません" description="期が決まると、その期の目標シートを書けるようになります。" />
      </>
    );
  }

  const [refs, people] = await Promise.all([loadMemberRefs(), loadPeople()]);
  const others = refs.filter((m) => !m.archived && m.id !== actor.id && goalAccess(actor, m.ref).view);
  const selfRef = refs.find((m) => m.id === actor.id && !m.archived) ?? null;
  const selfAccess = selfRef && !actor.isOwner ? goalAccess(actor, selfRef.ref) : null;
  const statuses = await loadGoalSheetStatuses(others.map((m) => m.id), period.code);
  const shokuseiOf = new Map(people.map((p) => [p.id, p.primaryShokuseiName ?? "—"]));

  const list =
    others.length > 0 ? (
      <section className="mb-12" aria-label="メンバーの目標シート">
        <h3 className="mb-3">メンバーの目標シート（{period.label}）</h3>
        <Table
          head={
            <tr>
              <Th>名前</Th>
              <Th className="w-40">職制</Th>
              <Th className="w-28">状態</Th>
              <Th className="w-48">更新</Th>
              <Th className="w-px" />
            </tr>
          }
        >
          {others.map((m) => {
            const updated = statuses.get(m.id);
            return (
              <tr key={m.id}>
                <Td className="font-semibold">
                  <Link href={`/goals/${m.id}`}>{m.name}</Link>
                </Td>
                <Td>{shokuseiOf.get(m.id) ?? "—"}</Td>
                <Td>{updated ? <Badge tone="info">記入中</Badge> : <Badge>未記入</Badge>}</Td>
                <Td className="tabular-nums text-sm text-muted">{updated ? formatDateTime(updated) : "—"}</Td>
                <Td className="w-px">
                  <ButtonLink href={`/goals/${m.id}`} size="sm" variant="secondary">
                    開く
                  </ButtonLink>
                </Td>
              </tr>
            );
          })}
        </Table>
      </section>
    ) : null;

  if (!selfRef || !selfAccess?.view) {
    return (
      <>
        {header("今の期の目標シートです。メンバーの名前を押すと開きます。")}
        {list ?? <EmptyState title="見られる目標シートはありません" />}
      </>
    );
  }

  return (
    <>
      {list ? (
        <>
          {header("今の期の目標シートです。上はメンバーのシート、下は自分のシートです。")}
          {list}
        </>
      ) : null}
      <GoalSheet viewer={actor} subject={{ id: selfRef.id, ref: selfRef.ref }} access={selfAccess} period={period} />
    </>
  );
}
