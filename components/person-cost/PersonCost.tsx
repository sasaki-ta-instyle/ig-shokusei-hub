/**
 * 一人にかかっている金額の表示（lib/pl/person-cost.ts の結果を出すだけ）。
 * 見られるのは cost.viewPersonTotal の人だけ（lib/talent/access の canViewPersonCost）。呼ぶ側で判定してから、見られる人の分だけ渡す。
 * - PersonCostDetail：人のページの「かかっている金額」の中身（内訳・PL に入らないアカウント・入っていないもの）
 * - PersonCostTable：職制 DB のメンバータブの一覧（人ごと＋合計行）
 */
import Link from "next/link";
import { Table, Td, Th } from "@/components/ui";
import { formatYen } from "@/lib/format";
import type { PersonCost, PersonCostAnnual, PersonCostMonthly } from "@/lib/pl";

/** PL に入らないアカウントの説明（表の下に添える）。 */
export const NON_PL_ACCOUNT_NOTE = "PL外のアカウント＝SmartHR・ジンジャーなど、個人インフラ・職制インフラに入っていないサービスのアカウント（1 アカウントあたりの月額）";

const LINES: { key: keyof PersonCostMonthly; label: string }[] = [
  { key: "salary", label: "月収" },
  { key: "allowance", label: "手当（家賃補助・交通費）" },
  { key: "welfare", label: "法定福利費" },
  { key: "personalTools", label: "個人のツール" },
  { key: "otherFixed", label: "確定拠出・共通のツール" },
  { key: "nonPlAccounts", label: "PL外のアカウント" },
];

export function PersonCostDetail({ cost }: { cost: PersonCost }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3">
        <Tile label="月の合計" value={formatYen(cost.monthly.total)} />
        <Tile label="年の合計" value={formatYen(cost.annual.total)} sub={cost.annual.bonus > 0 ? "直近 1 年のボーナスと、その法定福利費を含みます" : undefined} />
      </div>
      <Table
        dense
        head={
          <tr>
            <Th>内訳</Th>
            <Th num className="w-40">月額</Th>
            <Th num className="w-40">年額</Th>
          </tr>
        }
      >
        {LINES.map((l) => (
          <tr key={l.key}>
            <Td>{l.label}</Td>
            <Td num>{formatYen(cost.monthly[l.key])}</Td>
            <Td num>{formatYen(cost.annual[l.key])}</Td>
          </tr>
        ))}
        <tr>
          <Td>ボーナス（直近 1 年）</Td>
          <Td num className="text-muted">—</Td>
          <Td num>{formatYen(cost.annual.bonus)}</Td>
        </tr>
        <tr className="font-semibold">
          <Td>合計</Td>
          <Td num>{formatYen(cost.monthly.total)}</Td>
          <Td num>{formatYen(cost.annual.total)}</Td>
        </tr>
      </Table>
      <div>
        <h4 className="mb-2 text-sm font-semibold">PL外のアカウント</h4>
        {cost.nonPlAccountLines.length === 0 ? (
          <p className="text-sm text-muted">ありません。</p>
        ) : (
          <Table dense head={<tr><Th>サービス</Th><Th num className="w-24">アカウント</Th><Th num className="w-40">月額</Th></tr>}>
            {cost.nonPlAccountLines.map((l) => (
              <tr key={l.service}>
                <Td>{l.service}</Td>
                <Td num>{l.count}</Td>
                <Td num>{formatYen(l.monthly)}</Td>
              </tr>
            ))}
          </Table>
        )}
        <p className="mt-2 text-xs text-muted">{NON_PL_ACCOUNT_NOTE}</p>
      </div>
      <Missing items={cost.missing} />
      <p className="text-xs text-muted">今日の時点の額です。年額は月額の 12 か月分に、直近 1 年のボーナスを足した額です。法定福利費は月収・家賃補助・交通費（とボーナス）に掛かります。</p>
    </div>
  );
}

export function PersonCostTable({
  rows,
  total,
}: {
  rows: readonly { id: number; name: string; handle: string | null; cost: PersonCost }[];
  total: { monthly: PersonCostMonthly; annual: PersonCostAnnual };
}) {
  return (
    <div className="flex flex-col gap-2">
      <Table
        head={
          <tr>
            <Th>名前</Th>
            {LINES.map((l) => (
              <Th key={l.key} num>
                {l.key === "allowance" ? "手当" : l.label}
              </Th>
            ))}
            <Th num>月の合計</Th>
            <Th num>年の合計</Th>
          </tr>
        }
      >
        {rows.map((r) => (
          <tr key={r.id}>
            <Td className="font-medium whitespace-nowrap">
              {r.handle ? <Link href={`/${r.handle}`}>{r.name}</Link> : r.name}
              {r.cost.missing.length > 0 ? <div className="text-xs font-normal text-muted">{r.cost.missing.join("／")}</div> : null}
            </Td>
            {LINES.map((l) => (
              <Td key={l.key} num>{formatYen(r.cost.monthly[l.key])}</Td>
            ))}
            <Td num className="font-semibold">{formatYen(r.cost.monthly.total)}</Td>
            <Td num className="font-semibold">{formatYen(r.cost.annual.total)}</Td>
          </tr>
        ))}
        <tr className="font-semibold">
          <Td>合計</Td>
          {LINES.map((l) => (
            <Td key={l.key} num>{formatYen(total.monthly[l.key])}</Td>
          ))}
          <Td num>{formatYen(total.monthly.total)}</Td>
          <Td num>{formatYen(total.annual.total)}</Td>
        </tr>
      </Table>
      <p className="text-xs text-muted">
        今日の時点の月額。手当＝家賃補助・交通費。年の合計は月の合計の 12 か月分に、直近 1 年のボーナスとその法定福利費を足した額です。{NON_PL_ACCOUNT_NOTE}。
      </p>
    </div>
  );
}

function Missing({ items }: { items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 rounded-[var(--r)] bg-surface px-4 py-3 text-sm">
      {items.map((m) => (
        <li key={m}>{m}</li>
      ))}
    </ul>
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
