/**
 * /360 360度評価：回答中の期で自分が答える割り当て（自己評価が先、相手は名前順）と進み具合。
 * サイドバーの「360度評価」から全員が開ける。答えられるのは評価者本人だけ（lib/authz の r360.answer）。
 * AUTH_MODE=open は本人確認が無いので割り当てを読まず、案内だけを出す（lib/talent/access の canAnswerR360）。
 */
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle, LockSimple, PencilSimpleLine } from "@phosphor-icons/react/dist/ssr";
import { Badge, Budoux, ButtonLink, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { requireActorPage } from "@/lib/session";
import { canAnswerR360, showR360Nav } from "@/lib/talent/access";
import { cyclesWithResultsFor, getOpenCycle, myAssignments } from "@/lib/r360/data";
import { QUESTION_COUNT } from "@/lib/r360/questions";
import { CycleBadge } from "./_components/ResultBlocks";

export const metadata: Metadata = { title: "360度評価 | 職制ハブ" };

export default async function R360Page() {
  const actor = await requireActorPage();
  // R360_AUDIENCE=admin（運用テスト中）は管理者と R360_TESTERS の人以外にページごと出さない（lib/r360/audience.ts）
  if (!showR360Nav(actor)) notFound();
  const header = (
    <PageHeader
      eyebrow="360"
      title="360度評価"
      description="評価の組（管理者が組みます）の相手と自分について、111 問に はい／いいえ で答えます。押すたびに保存され、111 問そろうと提出できます。結果は点数だけで、期を締めた後に本人・上長・職制長・管理者が見ます。誰がどう答えたかは出しません。回答中は本人だけが自分の自己評価の点を見られます。"
    />
  );

  if (!canAnswerR360(actor, actor.id)) {
    return (
      <>
        {header}
        <EmptyState
          icon={<LockSimple size={32} />}
          title="試験公開中は 360度評価に答えられません"
          description="今は「表示する人」を選ぶだけで誰としても開ける状態（本人確認なし）のため、回答と結果は閉じています。ログインのある公開に切り替わると開きます。"
        />
      </>
    );
  }

  const [cycle, withResults] = await Promise.all([getOpenCycle(), cyclesWithResultsFor(actor.id, { includeOpen: true })]);
  const rows = cycle ? await myAssignments(cycle.id, actor.id) : [];
  const done = rows.filter((r) => r.submittedAt !== null).length;
  const latestResult = withResults[0] ?? null;

  return (
    <>
      {header}
      {!cycle ? (
        <EmptyState title="回答中の 360度評価はありません" description="管理者が期を開くと、ここに自分の割り当てが出ます。" />
      ) : rows.length === 0 ? (
        <EmptyState
          title={`${cycle.name} の割り当てはありません`}
          description="評価の組に入っていないため、この期は答える相手がいません。組に入ると、回答中の期でもすぐ答えられるようになります。"
        />
      ) : (
        <section className="mb-8" aria-label="自分の割り当て">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h3>{cycle.name}</h3>
            <CycleBadge status={cycle.status} />
            <span className="tabular-nums text-sm text-muted">
              {done} / {rows.length} 件 提出済み
            </span>
          </div>
          <Table
            head={
              <tr>
                <Th>評価する相手</Th>
                <Th className="w-32">種類</Th>
                <Th num className="w-32">回答</Th>
                <Th className="w-32">状態</Th>
                <Th className="w-px" />
              </tr>
            }
          >
            {rows.map((a) => (
              <tr key={a.id}>
                <Td className="font-semibold">{a.kind === "self" ? `${a.rateeName}（自分）` : a.rateeName}</Td>
                <Td>{a.kind === "self" ? "自己評価" : "相手の評価"}</Td>
                <Td num>
                  {a.answered} / {QUESTION_COUNT}
                </Td>
                <Td>
                  {a.submittedAt ? (
                    <Badge tone="success">
                      <CheckCircle size={14} weight="bold" aria-hidden />
                      提出済み
                    </Badge>
                  ) : a.answered > 0 ? (
                    <Badge tone="warning">回答中</Badge>
                  ) : (
                    <Badge>未回答</Badge>
                  )}
                </Td>
                <Td className="w-px">
                  <ButtonLink
                    href={`/360/answer/${a.id}`}
                    size="sm"
                    variant={a.submittedAt ? "secondary" : "primary"}
                    icon={a.submittedAt ? undefined : <PencilSimpleLine size={16} />}
                  >
                    {a.submittedAt ? "見る" : a.answered > 0 ? "続きを答える" : "答える"}
                  </ButtonLink>
                </Td>
              </tr>
            ))}
          </Table>
          <p className="mt-3 text-xs text-muted">
            <Budoux>直近半年、その行動ができていれば「はい」、できていない・できていないことがあれば「いいえ」。提出した後は回答を変えられません。</Budoux>
          </p>
        </section>
      )}

      {latestResult ? (
        <section aria-label="自分の結果">
          <h3 className="mb-3">自分の結果</h3>
          <ul className="flex flex-col gap-2">
            {withResults.map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-[var(--r)] bg-surface px-4 py-3">
                <Link href={`/360/results/${c.id}/${actor.id}`} className="font-semibold">
                  {c.name}
                </Link>
                <CycleBadge status={c.status} />
                <span className="tabular-nums text-xs text-muted">{c.periodKey}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
