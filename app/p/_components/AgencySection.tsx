/**
 * プロジェクトページの「代行」（spec §5 /p/[id]）。代行のプロジェクトだけに出す。
 * - 見られる人全員：数え方・相手の会社・数える期間
 * - agency.manage（管理者・その職制の職制長）：率の履歴（足す・消す）と、今の期の月ごとの代行売上（実績・目標）
 * 率・金額は会社の売上・人の給与を推し量れるので、ほかの人には DB から読まない（呼ぶ側で manage = false なら rates も月の額も渡さない）。
 */
import { ActionForm, Badge, Input, Select, Table, Td, Th } from "@/components/ui";
import { formatDate, formatManAuto, formatPct } from "@/lib/format";
import { AGENCY_BASIS_LABEL } from "@/lib/agency-labels";
import { monthLabel, type AgencyContractResult } from "@/lib/pl";
import type { ProjectAgency } from "../_lib/agency";
import { deleteAgencyRateAction, saveAgencyRateAction } from "../_lib/actions";

const man = formatManAuto;

export function AgencySection({
  projectId,
  agency,
  companyName,
  startDate,
  endDate,
  manage,
  members,
  memberName,
  monthly,
  today,
}: {
  projectId: number;
  agency: ProjectAgency;
  companyName: string | null;
  startDate: string | null;
  endDate: string | null;
  /** agency.manage。false なら率・金額は出さない（agency.rates も null で来る）。 */
  manage: boolean;
  /** 給与の負担に選べる、この職制のメンバー（manage のときだけ）。 */
  members: { id: number; name: string }[];
  memberName: (id: number | null) => string | null;
  /** 今の期の月ごとの額（manage で、期があるときだけ）。 */
  monthly: { periodLabel: string; months: string[]; contract: AgencyContractResult | null } | null;
  today: string;
}) {
  const rates = manage ? (agency.rates ?? []) : [];
  const isShare = agency.basis === "salary_share";
  const c = monthly?.contract ?? null;
  return (
    <section className="hub-section" aria-label="代行">
      <div className="flex flex-wrap items-baseline gap-3">
        <h3>代行</h3>
        <Badge tone="info">{AGENCY_BASIS_LABEL[agency.basis]}</Badge>
        <span className="text-sm text-muted">
          相手：{companyName ?? "会社なし"}・数える期間：{startDate ? formatDate(startDate, { withYear: true }) : "はじめから"}〜{endDate ? formatDate(endDate, { withYear: true }) : "終わりなし"}
        </span>
      </div>
      <p className="text-xs text-muted">
        {isShare
          ? "毎月、負担するメンバーの月収 × 負担の率が、この職制の代行売上（PL の収入）になります。手当・法定福利費は入れません。"
          : "毎月、相手の会社の売上の実績 × 率が、この職制の代行売上（PL の収入）になります。売上の実績は管理者が 管理 → 会社と売上予算 で入れます。"}
        数える月はプロジェクトの開始日〜終了日にかかる月で、率はその月の月末に効いている率です。
      </p>
      {!manage ? (
        <p className="text-xs text-muted">率と金額は管理者・この職制の職制長が見られます。</p>
      ) : (
        <>
          {c && monthly ? (
            <Table
              head={
                <tr>
                  <Th>{monthly.periodLabel}</Th>
                  {monthly.months.map((m) => (
                    <Th key={m} num>{monthLabel(m)}</Th>
                  ))}
                  <Th num>計</Th>
                </tr>
              }
            >
              <tr>
                <Td>実績</Td>
                {c.actualByMonth.map((v, i) => (
                  <Td key={i} num className={c.missingActualMonths.includes(monthly.months[i]) ? "text-warning" : ""}>
                    {c.missingActualMonths.includes(monthly.months[i]) ? "未入力" : man(v)}
                  </Td>
                ))}
                <Td num className="font-semibold">{man(c.actualByMonth.reduce((s, v) => s + v, 0))}</Td>
              </tr>
              <tr>
                <Td>目標</Td>
                {c.planByMonth.map((v, i) => (
                  <Td key={i} num className="text-muted">{man(v)}</Td>
                ))}
                <Td num className="text-muted">{man(c.planByMonth.reduce((s, v) => s + v, 0))}</Td>
              </tr>
            </Table>
          ) : null}
          {c && c.missingSalary.length > 0 ? (
            <p className="text-xs text-error">
              月収が出ない人がいます（報酬が未登録、または社長・社員以外）：{[...new Set(c.missingSalary.map((x) => x.memberId))].map((id) => memberName(id) ?? `メンバー ${id}`).join("・")}。その分は 0 円で数えています。
            </p>
          ) : null}
          <Table
            head={
              <tr>
                {isShare ? <Th>負担するメンバー</Th> : null}
                <Th>適用日</Th>
                <Th num>率</Th>
                <Th />
              </tr>
            }
          >
            {rates.map((r) => (
              <tr key={r.id}>
                {isShare ? <Td>{memberName(r.memberId) ?? `メンバー ${r.memberId}`}</Td> : null}
                <Td className="tabular-nums">{formatDate(r.effectiveOn, { withYear: true })}</Td>
                <Td num>{formatPct(r.ratePct)}</Td>
                <Td>
                  <ActionForm action={deleteAgencyRateAction} submitLabel="消す" submitVariant="secondary" confirmMessage="この率の行を消します（間違えた行の訂正。やめるときは 0 % の行を足します）。よろしいですか？">
                    <input type="hidden" name="projectId" value={projectId} />
                    <input type="hidden" name="rateId" value={r.id} />
                  </ActionForm>
                </Td>
              </tr>
            ))}
          </Table>
          <ActionForm action={saveAgencyRateAction} submitLabel="率を足す" className="flex-wrap items-end">
            <input type="hidden" name="projectId" value={projectId} />
            {isShare ? (
              <Select label="負担するメンバー" name="memberId" required placeholder="選ぶ" options={members.map((m) => ({ value: m.id, label: m.name }))} className="w-44" />
            ) : null}
            <Input label="適用日" name="effectiveOn" type="date" required defaultValue={`${today.slice(0, 7)}-01`} className="w-44" />
            <Input label="率（%）" name="ratePct" type="number" min={0} max={100} step={0.01} required className="w-28 text-right" />
          </ActionForm>
          <p className="text-xs text-muted">率を変えるときは新しい適用日の行を足します（同じ適用日の行は上書き）。やめるときは 0 % の行を足します。過去の月の額は、その月に効いていた率のまま変わりません。</p>
        </>
      )}
    </section>
  );
}
