/**
 * 人のページの「個人インフラ」（タレントの下）。その人に掛かる月額：
 * - 共通のツール：管理 → 1 人あたりの費用（全員に掛かる）。読み取りだけ
 * - 個人のツール：その人のアカウント（席）に付くもの（member_tools）。本人と管理者が入れる
 * - 手当：確定拠出・家賃補助・交通費（member_allowances）。本人と管理者が入れる
 * どれも人件費に入り、ログの時間に応じて職制に付く（lib/pl/wage.ts・payroll.ts）。チームで共有するものは職制 PL の「職制インフラ」。
 * 見られるのは報酬と同じ範囲（talent.viewCompensation）、入れられるのは talent.editInfra（lib/talent/access の canEditInfra）。
 * 今日の時点で経費で持つ人（グレード I・雇用区分が社員以外。lib/pl/wage.ts の isExpensedOn）は、ここの額が PL に入らない旨を添える。
 * 雇用区分の履歴はここで読む（呼ぶ側が報酬を見られる人にだけ描くので、見える範囲は広がらない）。
 */
import Link from "next/link";
import { Table, Td, Th } from "@/components/ui";
import { formatDate, formatYen } from "@/lib/format";
import { infraMonthlyOn, isExpensedOn, perHeadItemsOn, type GradeChangeIn } from "@/lib/pl";
import { loadEmploymentRows } from "@/lib/members/employment";
import { loadPerHeadCosts } from "@/lib/pl/queries";
import { loadAllowances, loadMemberTools } from "@/lib/talent/queries";
import { AllowanceForm, AllowanceHistory, MemberToolForm, MemberToolHistory } from "./TalentForms";
import { Reveal } from "./Reveal";

export async function PersonalInfra({
  memberId,
  editable,
  showAdminLink,
  grades,
  today,
  defaultOpen = false,
  shokuseiId,
}: {
  memberId: number;
  editable: boolean;
  showAdminLink: boolean;
  /** その人のグレードの履歴（今日グレード I かを見る）。 */
  grades: readonly GradeChangeIn[];
  today: string;
  /** 最初から開いておく（オーナー）。 */
  defaultOpen?: boolean;
  /** 主な職制（職制インフラへのリンク先）。無ければ職制 PL の既定の職制。 */
  shokuseiId: number | null;
}) {
  const [perHead, tools, allowances, employment] = await Promise.all([
    loadPerHeadCosts(),
    loadMemberTools(memberId),
    loadAllowances(memberId),
    loadEmploymentRows([memberId]),
  ]);
  const expensed = isExpensedOn({ grades, employment: employment.get(memberId) ?? [] }, today);
  const common = perHeadItemsOn(perHead, today);
  const currentTools = perHeadItemsOn(tools, today);
  const currentToolIds = tools.filter((t) => currentTools.some((c) => c.name === t.name && c.effectiveOn === t.effectiveOn)).map((t) => t.id);
  const m = infraMonthlyOn(allowances, perHead, tools, today);

  return (
    <Reveal defaultOpen={defaultOpen} title="個人インフラ" note="その人に掛かる月額。人件費に入り、ログの時間に応じて職制に付きます">

      <div className="mb-6 grid grid-cols-4 gap-3">
        <Tile label="今の月額の合計（人件費に入る分）" value={formatYen(m.total)} sub={expensed ? "社長・社員以外（アルバイト・派遣・業務委託）は人件費ではなく経費で持つので、ここの額は PL に入りません" : "法定福利費は家賃補助・交通費にだけ掛かります"} />
        <Tile label="共通のツール" value={formatYen(m.common)} />
        <Tile label="個人のツール" value={formatYen(m.personal)} />
        <Tile label="手当" value={formatYen(m.dc + m.housing + m.commute)} sub={`確定拠出 ${formatYen(m.dc)}・家賃補助 ${formatYen(m.housing)}・交通費 ${formatYen(m.commute)}`} />
      </div>

      <div className="flex flex-col gap-8">
        <div>
          <div className="mb-2 flex flex-wrap items-baseline gap-3">
            <h4 className="text-sm font-semibold">共通のツール</h4>
            <span className="text-xs text-muted">全員に掛かるもの（管理 → 1 人あたりの費用）</span>
            {showAdminLink ? (
              <Link href="/admin?tab=perHead" className="text-xs underline">
                管理画面で直す
              </Link>
            ) : null}
          </div>
          {common.length === 0 ? (
            <p className="text-sm text-muted">ありません。</p>
          ) : (
            <Table dense head={<tr><Th>名前</Th><Th>適用日</Th><Th num>月額</Th></tr>}>
              {common.map((c) => (
                <tr key={c.name}>
                  <Td>{c.name}</Td>
                  <Td className="tabular-nums whitespace-nowrap">{formatDate(c.effectiveOn, { withYear: true })} から</Td>
                  <Td num>{formatYen(c.monthlyAmount)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-baseline gap-3">
            <h4 className="text-sm font-semibold">個人のツール</h4>
            <span className="text-xs text-muted">
              その人のアカウント（席）に付くもの（ChatGPT・ConoHa など）。人件費に入り、時間に応じて職制に付きます。チームで共有するもの（チームプラン・サーバ・共有アカウントなど）は職制 PL の
              <Link href={shokuseiId === null ? "/pl#infra" : `/pl?shokusei=${shokuseiId}#infra`} className="mx-1 underline">
                職制インフラ
              </Link>
              へ
            </span>
          </div>
          {editable ? (
            <div className="mb-4">
              <MemberToolForm memberId={memberId} today={today} />
            </div>
          ) : null}
          {tools.length === 0 ? (
            <p className="text-sm text-muted">ありません。</p>
          ) : (
            <MemberToolHistory memberId={memberId} rows={tools} currentIds={currentToolIds} editable={editable} today={today} />
          )}
          <p className="mt-2 text-xs text-muted">名前ごとに、適用日から次の行の前日まで効きます。額を変えるときは新しい適用日で足し、やめるときは「やめる」（今日で 0 円の行を足す）。</p>
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-baseline gap-3">
            <h4 className="text-sm font-semibold">手当（確定拠出・家賃補助・交通費）</h4>
            <span className="text-xs text-muted">適用日ごとに足し、次の行の前日まで効きます。家賃補助・交通費には法定福利費を掛けます。間違えた行は消して入れ直します</span>
          </div>
          {editable ? (
            <div className="mb-4">
              <AllowanceForm memberId={memberId} today={today} />
            </div>
          ) : null}
          {allowances.length === 0 ? (
            <p className="text-sm text-muted">ありません。</p>
          ) : (
            <AllowanceHistory memberId={memberId} rows={allowances} editable={editable} />
          )}
        </div>
      </div>
    </Reveal>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[var(--r)] bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="tabular-nums mt-1 font-display text-xl font-semibold">{value}</div>
      {sub ? <div className="mt-1 text-xs text-muted">{sub}</div> : null}
    </div>
  );
}
