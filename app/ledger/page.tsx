/**
 * 業務台帳（spec §5 `/ledger`・design.md §6-2 / §16-2）。
 * クライアント → 仕事（KGI → 結果）→ タスク（KPI）、締め切り → 完了、時間（見込み）、コスト、判定。
 * 時間・コストは承認済みのログだけ。未承認の時間は横に「未承認 ◯h」と並べる。
 * 見る人は本人と上長（authz の ledger.view）。メンバー同士を並べて比べる表は作らない（1 人ずつ）。
 * コスト（円）は本人と管理者だけ（cost.viewByMember）。上長・職制長が部下の台帳を見るときは時間だけ。
 */
import type { Metadata } from "next";
import Link from "next/link";
import { DownloadSimple, Notebook } from "@phosphor-icons/react/dist/ssr";
import { Badge, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { todayIso } from "@/lib/dates";
import { formatDate, formatHours, formatManAuto, formatYen } from "@/lib/format";
import { getMemberLedger } from "@/lib/pl/queries";
import type { HoursCost, LedgerProjectGroup, LedgerTaskRow, LedgerTotals } from "@/lib/pl";
import { requireActorPage } from "@/lib/session";
import { can } from "@/lib/authz";
import { BadParam, resolveLedgerContext } from "./_lib/context";
import { JUDGEMENT_LABEL } from "@/lib/status";
import { MemberPicker } from "./MemberPicker";

export const metadata: Metadata = { title: "業務台帳 | 職制ハブ" };

const man = formatManAuto;

export default async function LedgerPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string | string[]; member?: string | string[] }>;
}) {
  const actor = await requireActorPage();
  const sp = await searchParams;
  let ctx;
  try {
    ctx = await resolveLedgerContext(actor, sp);
  } catch (err) {
    if (err instanceof BadParam) {
      return <EmptyState icon={<Notebook size={32} />} title={err.message} description="台帳の最初の画面からやり直してください。" />;
    }
    throw err;
  }
  if (!ctx) return <EmptyState icon={<Notebook size={32} />} title="期がまだありません" />;
  const { period, periods, members, target } = ctx;
  const { ledger, comparison } = await getMemberLedger(target.id, period.id);
  const today = todayIso();
  const q = (over: { period?: number; member?: number }) =>
    `?period=${over.period ?? period.id}&member=${over.member ?? target.id}`;

  const t = ledger.total;
  const showYen = can(actor, "cost.viewByMember", { memberId: target.id });
  const empty = ledger.clients.length === 0 && ledger.outside.length === 0;

  return (
    <>
      <PageHeader
        eyebrow="LEDGER"
        title={target.id === actor.id ? "自分の業務台帳" : `${target.name} の業務台帳`}
        description={
          showYen
            ? "クライアント → 仕事 → タスクの順に、かかった時間とコストを並べます。見る人は本人と上長だけです（コストは本人と管理者だけ）。"
            : "クライアント → 仕事 → タスクの順に、かかった時間を並べます。コスト（円）は本人と管理者だけが見られます。"
        }
        actions={
          <a href={withBasePath(`/ledger/csv${q({})}`)} className="btn btn-secondary btn-sm" download>
            <DownloadSimple size={16} />
            CSV
          </a>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-4">
        <nav className="tabs" aria-label="期">
          {periods.map((p) => (
            <Link key={p.id} href={`/ledger${q({ period: p.id })}`} className="tab" aria-selected={p.id === period.id} role="tab">
              {p.label}
            </Link>
          ))}
        </nav>
        {members.length > 1 ? (
          <MemberPicker periodId={period.id} value={target.id} options={members.map((m) => ({ id: m.id, name: m.name }))} />
        ) : null}
      </div>

      <dl className="mb-8 grid grid-cols-5 gap-3">
        <Stat label="時間（承認済み）" value={formatHours(t.hours)} sub={t.estimatedHours > 0 ? `タスクの見込み ${formatHours(t.estimatedHours)}` : undefined} />
        {showYen ? (
          <Stat label="コスト" value={man(t.cost)} sub={t.missingWage ? "時給なしの時間は入っていません" : formatYen(t.cost)} tone={t.missingWage ? "warning" : undefined} />
        ) : (
          <Stat label="うち残業" value={formatHours(t.overtimeHours)} sub="承認済みの時間のうち" />
        )}
        <Stat label="KPI 達成" value={`${t.kpi.achieved}/${t.kpi.judged}`} sub="判定が付いたタスク" />
        <Stat label="締め切り守れた" value={`${t.deadline.kept}/${t.deadline.due}`} sub="完了したタスク" />
        <Stat
          label="未承認"
          value={formatHours(t.unapprovedHours)}
          sub={t.unapprovedHours > 0 ? "承認されると時間とコストに入ります" : "すべて承認済み"}
          tone={t.unapprovedHours > 0 ? "warning" : undefined}
        />
      </dl>

      {empty ? (
        <EmptyState icon={<Notebook size={32} />} title="この期のログと担当タスクはまだありません" description="やったことログを書くと、ここに自動で並びます。" />
      ) : (
        <Table
          head={
            <tr>
              <Th className="w-[13%]">クライアント</Th>
              <Th className="w-[22%]">仕事（KGI → 結果）</Th>
              <Th className="w-[22%]">タスク（KPI）</Th>
              <Th>締め切り → 完了</Th>
              <Th num>時間（見込み）</Th>
              {showYen ? <Th num>コスト</Th> : null}
              <Th>判定・結果</Th>
            </tr>
          }
        >
          {ledger.clients.map((c) => (
            <ClientRows key={c.companyId ?? "none"} name={c.name} groups={c.projects} subtotal={c.subtotal} today={today} showYen={showYen} />
          ))}
          {ledger.outside.map((o) => (
            <tr key={`out-${o.shokuseiId}`}>
              <Td>{o.name} 職制の中</Td>
              <Td>教育・職制の定例など（仕事に付かない時間）</Td>
              <Td className="text-muted">—</Td>
              <Td className="text-muted">—</Td>
              <Td num><HoursCell hc={o} /></Td>
              {showYen ? <Td num><Yen hc={o} /></Td> : null}
              <Td className="text-muted">—</Td>
            </tr>
          ))}
          <tr>
            <Td className="!bg-surface-3 font-semibold">半期の合計</Td>
            <Td className="!bg-surface-3">クライアント {t.clientCount} 社・仕事 {t.projectCount} 件</Td>
            <Td className="!bg-surface-3">
              {t.taskCount} タスク（KPI 達成 {t.kpi.achieved}/{t.kpi.judged}）
            </Td>
            <Td className="!bg-surface-3">守れた {t.deadline.kept}/{t.deadline.due}</Td>
            <Td num className="!bg-surface-3 font-semibold"><HoursCell hc={t} estimated={t.estimatedHours} /></Td>
            {showYen ? <Td num className="!bg-surface-3 font-semibold"><Yen hc={t} /></Td> : null}
            <Td className="!bg-surface-3" />
          </tr>
        </Table>
      )}

      {comparison.length > 0 ? (
        <section className="mt-8">
          <h4 className="mb-3">前の期と比べた、同じ種類のタスク 1 件あたりの時間</h4>
          <Table head={<tr><Th>タスクの種類</Th><Th num>前の期</Th><Th num>この期</Th><Th num>差</Th></tr>}>
            {comparison.map((c) => (
              <tr key={c.kind}>
                <Td>{c.kind}</Td>
                <Td num>{formatHours(c.previousAvg)}</Td>
                <Td num>{formatHours(c.currentAvg)}</Td>
                <Td num>{c.currentAvg < c.previousAvg ? `−${formatHours(c.previousAvg - c.currentAvg)}（早くなった）` : c.currentAvg > c.previousAvg ? `＋${formatHours(c.currentAvg - c.previousAvg)}` : "0"}</Td>
              </tr>
            ))}
          </Table>
        </section>
      ) : null}

      <p className="mt-6 text-xs text-muted">
        {showYen
          ? "コスト = 承認済みの時間を、その時の実際の給与から出した時給（残業は割増）と、個人インフラ（手当・ツール）を時間あたりにした額で数えたもの（法定福利費は給与・家賃補助・交通費に掛ける。数字は仮）。時給は 月収 ÷（月の所定時間 ＋ 固定残業 × 割増）。社長・社員以外（アルバイト・派遣・業務委託）の時間は経費で持つので 0 円。"
          : "時間は承認済みのログだけ。未承認の時間は横に出します。"}
      </p>
    </>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "warning" }) {
  return (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`tabular-nums mt-1 font-display text-xl font-semibold ${tone === "warning" ? "text-warning" : ""}`}>{value}</dd>
      {sub ? <dd className="mt-1 text-xs text-muted">{sub}</dd> : null}
    </div>
  );
}

/** 円。時給が引けない時間があれば印を付ける（その分は円に入っていない）。 */
function Yen({ hc }: { hc: HoursCost }) {
  return (
    <span className="flex flex-col items-end">
      <span>{man(hc.cost)}</span>
      {hc.missingWage ? <span className="text-xs text-error">時給なしあり</span> : null}
    </span>
  );
}

function HoursCell({ hc, estimated }: { hc: HoursCost; estimated?: number | null }) {
  return (
    <span className="flex flex-col items-end">
      <span>
        {formatHours(hc.hours)}
        {estimated !== undefined && estimated !== null ? <span className="text-muted">（{formatHours(estimated)}）</span> : null}
      </span>
      {hc.overtimeHours > 0 ? <span className="text-xs text-muted">うち残業 {formatHours(hc.overtimeHours)}</span> : null}
      {hc.unapprovedHours > 0 ? <span className="text-xs text-warning">未承認 {formatHours(hc.unapprovedHours)}</span> : null}
    </span>
  );
}

function Deadline({ row, today }: { row: LedgerTaskRow; today: string }) {
  const { dueDate, completedAt } = row.task;
  if (!dueDate) return <span className="text-muted">—</span>;
  if (completedAt) {
    const late = row.lateDays ?? 0;
    return (
      <span className="num whitespace-nowrap">
        {formatDate(dueDate)} → {formatDate(completedAt)}
        {late > 0 ? <span className="ml-1 text-xs text-warning">（{late} 日遅れ）</span> : null}
      </span>
    );
  }
  const overdue = dueDate < today && row.task.status !== "canceled";
  return (
    <span className="num whitespace-nowrap">
      {formatDate(dueDate)} → <span className={overdue ? "text-error" : "text-muted"}>{overdue ? "未完了（遅れ）" : "未完了"}</span>
    </span>
  );
}

function ClientRows({
  name,
  groups,
  subtotal,
  today,
  showYen,
}: {
  name: string;
  groups: LedgerProjectGroup[];
  subtotal: LedgerTotals;
  today: string;
  /** コストの列を出すか（cost.viewByMember）。 */
  showYen: boolean;
}) {
  return (
    <>
      {groups.map((g, gi) =>
        g.rows.map((r, i) => {
          const showClient = gi === 0 && i === 0;
          const projectCell =
            i === 0 ? (
              g.project ? (
                <>
                  <div className="font-medium">{g.project.name}</div>
                  {g.project.kgi ? (
                    <div className="text-xs text-muted">
                      KGI：{g.project.kgi}
                      {g.project.kgiResult ? ` → ${g.project.kgiResult}` : ""}
                    </div>
                  ) : null}
                </>
              ) : (
                <span className="text-muted">仕事なし</span>
              )
            ) : (
              <span className="text-muted">〃</span>
            );
          if (r.kind === "misc") {
            return (
              <tr key={`${g.project?.id ?? "none"}-misc`}>
                <Td>{showClient ? name : <span className="text-muted">〃</span>}</Td>
                <Td>{projectCell}</Td>
                <Td className="text-muted">定例・2 時間未満の作業</Td>
                <Td className="text-muted">—</Td>
                <Td num><HoursCell hc={r} /></Td>
                {showYen ? <Td num><Yen hc={r} /></Td> : null}
                <Td className="text-muted">—</Td>
              </tr>
            );
          }
          return (
            <tr key={r.task.id}>
              <Td>{showClient ? name : <span className="text-muted">〃</span>}</Td>
              <Td>{projectCell}</Td>
              <Td>
                <div>{r.task.title}</div>
                {r.task.kpi ? <div className="text-xs text-muted">KPI：{r.task.kpi}</div> : null}
              </Td>
              <Td><Deadline row={r} today={today} /></Td>
              <Td num><HoursCell hc={r} estimated={r.task.estimatedHours} /></Td>
              {showYen ? <Td num><Yen hc={r} /></Td> : null}
              <Td>
                {r.task.judgement ? (
                  <Badge tone={r.task.judgement === "below" ? "warning" : r.task.judgement === "above" ? "success" : "default"}>
                    {JUDGEMENT_LABEL[r.task.judgement]}
                  </Badge>
                ) : (
                  <span className="text-xs text-muted">{r.task.status === "done" ? "判定待ち" : r.task.status === "canceled" ? "中止" : "進行中"}</span>
                )}
                {r.task.judgementReason ? <div className="mt-1 text-xs text-muted">{r.task.judgementReason}</div> : null}
              </Td>
            </tr>
          );
        }),
      )}
      <tr>
        <Td className="!bg-surface-2 font-semibold">{name} 小計</Td>
        <Td className="!bg-surface-2">仕事 {subtotal.projectCount} 件</Td>
        <Td className="!bg-surface-2">KPI 達成 {subtotal.kpi.achieved}/{subtotal.kpi.judged}</Td>
        <Td className="!bg-surface-2">守れた {subtotal.deadline.kept}/{subtotal.deadline.due}</Td>
        <Td num className="!bg-surface-2 font-semibold"><HoursCell hc={subtotal} estimated={subtotal.estimatedHours} /></Td>
        {showYen ? <Td num className="!bg-surface-2 font-semibold"><Yen hc={subtotal} /></Td> : null}
        <Td className="!bg-surface-2" />
      </tr>
    </>
  );
}
