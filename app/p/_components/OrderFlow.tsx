/**
 * プロジェクトのお金の流れ（サーバコンポーネント）。
 * 上：依頼の木（元請け → 2 次受け → 3 次受け…）。下：職制ごとの受けた・頼んだ・人件費・差し引き。
 * 数字は lib/pl の projectOrderFlow の結果を出すだけ。検収済みの金額がそのまま各職制 PL の社内売上・社内外注になる。
 */
import Link from "next/link";
import { ArrowRight } from "@phosphor-icons/react/dist/ssr";
import { Badge, Table, Td, Th } from "@/components/ui";
import { formatManAuto } from "@/lib/format";
import { tierLabel, type FlowEdge, type ProjectOrderFlow } from "@/lib/pl";

type Opt = { id: number; name: string };

const man = formatManAuto;

export function OrderFlow({
  flow,
  tasks,
  shokusei,
  projectShokuseiId,
  showLabor,
}: {
  flow: ProjectOrderFlow;
  /** 人件費と差し引き（人件費を含む）を出すか（cost.viewTotal）。false なら受けた・頼んだだけ。 */
  showLabor: boolean;
  tasks: { id: number; title: string; parentTaskId: number | null }[];
  shokusei: Opt[];
  projectShokuseiId: number;
}) {
  const name = (id: number) => shokusei.find((s) => s.id === id)?.name ?? "（アーカイブした職制）";
  // 立場：元請けと、受けた依頼の何次受けをすべて（同じ職制が 2 次と 3 次の両方で受けることもある）
  const standing = (id: number) => {
    const tiers = new Set(flow.edges.filter((e) => e.receiverShokuseiId === id && !(e.canceled && !e.accepted)).map((e) => e.tier));
    if (id === projectShokuseiId) tiers.add(1);
    return tiers.size === 0 ? "—" : [...tiers].sort((a, b) => a - b).map(tierLabel).join("・");
  };
  const titleOf = new Map(tasks.map((t) => [t.id, t.title]));
  const edgeIds = new Set(flow.edges.map((e) => e.taskId));
  // 再依頼の親は必ず依頼（edge）。1 段目は親が無い依頼
  const childrenOf = (parent: number | null) =>
    flow.edges.filter((e) => (parent === null ? e.parentTaskId === null || !edgeIds.has(e.parentTaskId) : e.parentTaskId === parent));

  const renderEdges = (list: FlowEdge[]) => (
    <ul className="flex flex-col gap-1.5 pl-5">
      {list.map((e) => (
        <li key={e.taskId} className="flex flex-col gap-1.5">
          <div className={`flex flex-wrap items-center gap-2 text-sm ${e.canceled && !e.accepted ? "text-muted line-through" : ""}`}>
            <ArrowRight size={16} className="text-muted" />
            <span className="font-semibold">{name(e.receiverShokuseiId)}</span>
            <Badge>{tierLabel(e.tier)}</Badge>
            <span>「{titleOf.get(e.taskId) ?? "—"}」</span>
            <span className="num">{e.amount !== null ? man(e.amount) : "金額未定"}</span>
            {e.accepted ? (
              <Badge tone="success">検収済み</Badge>
            ) : e.canceled ? (
              <Badge>中止</Badge>
            ) : (
              <Badge tone="warning">未検収</Badge>
            )}
          </div>
          {childrenOf(e.taskId).length > 0 ? renderEdges(childrenOf(e.taskId)) : null}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-[var(--r)] bg-surface px-4 py-3">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-semibold">{name(projectShokuseiId)}</span>
          <Badge tone="info">元請け</Badge>
          <span className="text-xs text-muted">予算（担当会社の売上予算 × 比率）から出す</span>
        </div>
        {renderEdges(childrenOf(null))}
      </div>

      <Table
        head={
          <tr>
            <Th>職制</Th>
            <Th>立場</Th>
            <Th num>受けた</Th>
            <Th num>頼んだ</Th>
            {showLabor ? <Th num>人件費</Th> : null}
            {showLabor ? <Th num>差し引き</Th> : null}
          </tr>
        }
      >
        {flow.parties.map((p) => (
          <tr key={p.shokuseiId}>
            <Td className="whitespace-nowrap">
              <Link href={`/pl?shokusei=${p.shokuseiId}`} className="underline underline-offset-4">
                {name(p.shokuseiId)}
              </Link>
            </Td>
            <Td className="whitespace-nowrap">{standing(p.shokuseiId)}</Td>
            <Td num>
              {p.tier === 1 && p.receivedAccepted === 0 ? <span className="text-xs text-muted">予算から</span> : man(p.receivedAccepted)}
              {p.receivedOpen > 0 ? <div className="text-xs text-muted">未検収 {man(p.receivedOpen)}</div> : null}
            </Td>
            <Td num>
              {man(p.orderedAccepted)}
              {p.orderedOpen > 0 ? <div className="text-xs text-muted">未検収 {man(p.orderedOpen)}</div> : null}
            </Td>
            {showLabor ? <Td num>{man(p.laborCost)}</Td> : null}
            {showLabor ? <Td num className={`font-semibold ${p.net < 0 ? "text-error" : ""}`}>{man(p.net)}</Td> : null}
          </tr>
        ))}
      </Table>
      <ul className="flex flex-col gap-1 text-xs text-muted">
        <li>検収した日の月に、受けた額は受け手の職制 PL の「社内売上」、頼んだ額は依頼元の「社内外注」に入ります（職制名から各 PL へ）。</li>
        <li>未検収の額は依頼元の財布の「約束済み」です。</li>
        {showLabor ? (
          <>
            <li>人件費は承認済みのログを、書いた人の実際の給与から出した時給と、個人インフラ（手当・ツール）で数えたもの（残業は割増、法定福利費込み）。</li>
            <li>差し引き = 受けた − 頼んだ − 人件費（検収済み・承認済みだけ）。元請けは予算から出すので、ここではマイナスになります。</li>
          </>
        ) : null}
      </ul>
    </div>
  );
}
