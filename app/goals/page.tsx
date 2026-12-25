/**
 * /goals 目標シート。上に期の切り替え（?period=。無ければ今の期）、その下に上長会の一覧（見られる人の記入・360度評価・昇格・ボーナス）、
 * いちばん下に自分のその期のシート。代表は自分のシートを持たず、一覧だけ（ふだんは人のページから開く）。
 * 一覧は見られるほかの人がいるときだけ出し、自分の行も入れる。円（ボーナス支給額）は行ごとに報酬を見られるときだけ、360度評価は行ごとに見られるときだけ。
 * 管理者として見ている管理者には「この期を締める」「締めを外す」、管理者と代表には CSV を出す。
 * GOAL_AUDIENCE=admin（運用テスト中）は管理者と代表にだけ開く（lib/goals/audience.ts）。AUTH_MODE=open は案内だけを出す。
 * 知らない ?period= は 404（今の期に黙って戻さない）。
 */
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DownloadSimple, LockSimple } from "@phosphor-icons/react/dist/ssr";
import { ActionForm, Badge, EmptyState, GradeChip, PageHeader, Table, Td, Th } from "@/components/ui";
import { requireActorPage } from "@/lib/session";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { withBasePath } from "@/lib/base-path";
import { formatDateTime, formatYen } from "@/lib/format";
import { formatValueScore } from "@/lib/goals/score";
import { getAuthMode } from "@/lib/auth-mode";
import { canCloseGoalPeriod, canExportGoalCsv, goalAccess, goalPageOpen } from "@/lib/goals/access";
import { loadGoalOverview, resolveGoalPeriod } from "@/lib/goals/data";
import type { GoalOverviewRow } from "@/lib/goals/overview";
import { goalPeriodQuery, type GoalPeriod } from "@/lib/goals/periods";
import { GoalSheet } from "./_components/GoalSheet";
import { closeGoalPeriod, reopenGoalPeriod } from "./actions";

export const metadata: Metadata = { title: "目標シート | 職制ハブ" };

export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ period?: string | string[] }> }) {
  const actor = await requireActorPage();
  if (!goalPageOpen(actor)) notFound();
  const header = (description?: string, actions?: ReactNode) => (
    <PageHeader eyebrow="GOAL SHEET" title="目標シート" description={description} actions={actions} />
  );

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

  const { period: rawPeriod } = await searchParams;
  const { periods, choice } = await resolveGoalPeriod(rawPeriod);
  if (choice.kind === "invalid") notFound();
  if (choice.kind === "none") {
    return (
      <>
        {header()}
        <EmptyState title="今の期が決まっていません" description="期が決まると、その期の目標シートを書けるようになります。" />
      </>
    );
  }
  const period = choice.period;

  const [refs, rows] = await Promise.all([loadMemberRefs(), loadGoalOverview(actor, period)]);
  const selfRef = refs.find((m) => m.id === actor.id && !m.archived) ?? null;
  const selfAccess = selfRef && !actor.isOwner ? goalAccess(actor, selfRef.ref) : null;
  const hasOthers = rows.some((r) => r.memberId !== actor.id);
  // 列を出すかは権限で決める（記入の有無で列が出たり消えたりしないように）
  const showGrade = rows.some((r) => r.gradeVisible);
  const showMoney = rows.some((r) => r.compensation);
  const canClose = canCloseGoalPeriod(actor);
  const csv = canExportGoalCsv(actor) ? (
    <a href={withBasePath(`/goals/csv${goalPeriodQuery(period)}`)} className="btn btn-secondary btn-sm" download>
      <DownloadSimple size={16} />
      CSV
    </a>
  ) : null;

  const toolbar = (
    <div className="mb-6 flex flex-wrap items-center gap-4">
      {periods.length > 1 ? (
        <nav className="tabs" aria-label="期">
          {periods.map((p) => (
            <Link key={p.code} href={`/goals${goalPeriodQuery(p)}`} className="tab" aria-selected={p.code === period.code} role="tab">
              {p.label}
            </Link>
          ))}
        </nav>
      ) : (
        <span className="text-sm text-muted">{period.label}</span>
      )}
      {period.closed ? <Badge tone="warning">締めた期</Badge> : null}
      <span className="flex-1" />
      {canClose ? <CloseControl period={period} /> : null}
    </div>
  );

  const list = hasOthers ? (
    <section className="mb-12" aria-label="メンバーの目標シート">
      <h3 className="mb-3">メンバーの目標シート（{period.label}）</h3>
      <OverviewTable rows={rows} period={period} showGrade={showGrade} showMoney={showMoney} />
    </section>
  ) : null;

  const description = period.closed ? `${period.label}は締めた期です。シートは見るだけです。` : `${period.label}の目標シートです。`;

  if (!selfRef || !selfAccess?.view) {
    return (
      <>
        {header(`${description}メンバーの名前を押すと開きます。`, csv)}
        {toolbar}
        {list ?? <EmptyState title="見られる目標シートはありません" />}
      </>
    );
  }

  return (
    <>
      {header(list ? `${description}上はメンバーの一覧、下は自分のシートです。` : description, csv)}
      {toolbar}
      {list}
      <GoalSheet viewer={actor} subject={{ id: selfRef.id, ref: selfRef.ref }} access={selfAccess} period={period} />
    </>
  );
}

function CloseControl({ period }: { period: GoalPeriod }) {
  return period.closed ? (
    <ActionForm action={reopenGoalPeriod} submitLabel="締めを外す" submitVariant="secondary" confirmMessage={`${period.label}の締めを外します。シートをまた書けるようになります。よろしいですか？`}>
      <input type="hidden" name="periodCode" value={period.code} />
    </ActionForm>
  ) : (
    <ActionForm action={closeGoalPeriod} submitLabel="この期を締める" submitVariant="secondary" confirmMessage={`${period.label}を締めます。締めると誰もシートを書けなくなります。よろしいですか？`}>
      <input type="hidden" name="periodCode" value={period.code} />
    </ActionForm>
  );
}

function OverviewTable({ rows, period, showGrade, showMoney }: { rows: GoalOverviewRow[]; period: GoalPeriod; showGrade: boolean; showMoney: boolean }) {
  const dash = <span className="text-muted">—</span>;
  return (
    <Table
      head={
        <tr>
          <Th>名前</Th>
          <Th>職制</Th>
          {showGrade ? <Th>グレード</Th> : null}
          <Th>記入</Th>
          <Th num>360度評価</Th>
          <Th num>昇格 合計</Th>
          <Th>判定</Th>
          <Th num>ボーナス</Th>
          {showMoney ? <Th num>ボーナス支給額</Th> : null}
        </tr>
      }
    >
      {rows.map((r) => (
        <tr key={r.memberId}>
          <Td className="font-semibold">
            <Link href={`/goals/${r.memberId}${goalPeriodQuery(period)}`}>{r.name}</Link>
          </Td>
          <Td>{r.shokusei ?? dash}</Td>
          {showGrade ? <Td>{r.grade ? <GradeChip grade={r.grade} className="text-xs" /> : dash}</Td> : null}
          <Td>
            <div className="flex flex-wrap items-center gap-2">
              {r.filled ? <Badge tone="info">記入中</Badge> : <Badge>未記入</Badge>}
              {r.updatedAt ? <span className="tabular-nums text-xs text-muted">{formatDateTime(r.updatedAt)}</span> : null}
            </div>
          </Td>
          <Td num>
            {r.valueScore === null ? (
              dash
            ) : (
              <span className="inline-flex items-center gap-2">
                {r.valueOverridden ? <Badge tone="warning">直した値</Badge> : null}
                {formatValueScore(r.valueScore)}
              </span>
            )}
          </Td>
          <Td num>{r.promotionTotal === null ? dash : `${r.promotionTotal}pt`}</Td>
          <Td>{r.judgement ?? dash}</Td>
          <Td num>{r.bonusPoints === null ? dash : `${r.bonusPoints}pt`}</Td>
          {showMoney ? <Td num>{r.bonusAmount === null ? dash : formatYen(r.bonusAmount)}</Td> : null}
        </tr>
      ))}
    </Table>
  );
}
