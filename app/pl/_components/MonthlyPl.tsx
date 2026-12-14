/**
 * 職制 PL の月別（職制 PL 雛形のスプレッドシートの「月ごとの計画・実績・前年」）。
 * 行 = 期の月 ＋ 半期計 ＋ 通期計、列 = 計画・実績・差・前年・前年差。見る項目はタブで切り替える。
 * 数字は lib/pl/queries の getShokuseiMonthly の結果を表示するだけ。
 */
import Link from "next/link";
import { Table, Td, Th } from "@/components/ui";
import { formatDiffMan, formatManAuto } from "@/lib/format";
import { diff, monthLabel, type PlResult } from "@/lib/pl";
import type { ShokuseiMonthly } from "@/lib/pl/queries";
import { moneyVisibility, plKeyVisible, type MoneyVisibility } from "../_lib/visibility";

export const MONTHLY_ITEMS = [
  { key: "profit", label: "職制の利益" },
  { key: "income", label: "収入の計" },
  { key: "expense", label: "支出の計" },
  { key: "budget", label: "予算" },
  { key: "internalSales", label: "社内売上" },
  { key: "laborCost", label: "人件費" },
  { key: "internalOrders", label: "社内外注" },
  { key: "externalSpend", label: "社外支出" },
] as const satisfies readonly { key: keyof PlResult; label: string }[];

export type MonthlyItemKey = (typeof MONTHLY_ITEMS)[number]["key"];

/** 見る人に出す項目（cost.viewTotal なしは収入側だけ。_lib/visibility.ts）。 */
export function visibleMonthlyItems(vis: MoneyVisibility) {
  return MONTHLY_ITEMS.filter((i) => plKeyVisible(i.key, vis));
}

/** URL の項目。出せない項目・知らない値は、出せる項目の先頭（viewTotal ありは利益、なしは収入の計）。 */
export function parseMonthlyItem(v: string | string[] | undefined, vis: MoneyVisibility): MonthlyItemKey {
  const s = Array.isArray(v) ? v[0] : v;
  const items = visibleMonthlyItems(vis);
  return items.find((i) => i.key === s)?.key ?? items[0].key;
}

const man = formatManAuto;
/** 支出の行は、計画より多いと悪い（差の色を逆にする）。 */
const EXPENSE_KEYS = new Set<MonthlyItemKey>(["expense", "laborCost", "internalOrders", "externalSpend"]);

export function MonthlyPl({
  monthly,
  item,
  currentMonth,
  hrefFor,
  laborBasis,
  showLabor,
}: {
  monthly: ShokuseiMonthly;
  /** 人件費と引き算で人件費が出る項目を出すか（cost.viewTotal）。 */
  showLabor: boolean;
  /** 予算を今の人件費から出す期（予算は 6 か月に均等割り）。 */
  laborBasis: boolean;
  item: MonthlyItemKey;
  /** 今日の月 'YYYY-MM'。これより後の月は実績を出さない。 */
  currentMonth: string;
  hrefFor: (item: MonthlyItemKey) => string;
}) {
  const pick = (r: PlResult | null) => (r === null ? null : r[item]);
  const bad = (d: number | null) => d !== null && (EXPENSE_KEYS.has(item) ? d > 0 : d < 0);

  const row = (key: string, label: string, plan: PlResult | null, actual: PlResult | null, lastYear: PlResult | null, opts: { total?: boolean; current?: boolean } = {}) => {
    const p = pick(plan);
    const a = pick(actual);
    const ly = pick(lastYear);
    const d = a === null ? null : diff(a, p);
    const dy = a === null ? null : diff(a, ly);
    const bg = opts.total ? "!bg-surface-2 font-semibold" : opts.current ? "!bg-surface-3" : "";
    return (
      <tr key={key}>
        <Td className={`${bg} whitespace-nowrap`}>
          {label}
          {opts.current ? <span className="ml-2 text-xs text-muted">今月</span> : null}
        </Td>
        <Td num className={bg}>{p === null ? <span className="text-muted">—</span> : man(p)}</Td>
        <Td num className={`${bg} font-semibold`}>{a === null ? <span className="text-muted">—</span> : man(a)}</Td>
        <Td num className={`${bg} ${bad(d) ? "text-error" : ""}`}>{d === null ? "" : formatDiffMan(d)}</Td>
        <Td num className={`${bg} text-muted`}>{ly === null ? "—" : man(ly)}</Td>
        <Td num className={`${bg} ${bad(dy) ? "text-error" : ""}`}>{dy === null ? "" : formatDiffMan(dy)}</Td>
      </tr>
    );
  };

  return (
    <>
      <nav className="tabs mb-4 flex-wrap" aria-label="月別に見る項目">
        {visibleMonthlyItems(moneyVisibility(showLabor, laborBasis ? "labor" : "ratio")).map((i) => (
          <Link key={i.key} href={hrefFor(i.key)} className="tab" role="tab" aria-selected={i.key === item} scroll={false}>
            {i.label}
          </Link>
        ))}
      </nav>
      <Table
        head={
          <tr>
            <Th className="w-32">月</Th>
            <Th num>計画</Th>
            <Th num>実績</Th>
            <Th num>差（実績 − 計画）</Th>
            <Th num>前年</Th>
            <Th num>前年との差</Th>
          </tr>
        }
      >
        {monthly.rows.map((r) =>
          row(r.month, monthLabel(r.month), r.plan, r.month > currentMonth ? null : r.actual, r.lastYear, { current: r.month === currentMonth }),
        )}
        {row("half", `${monthly.half.label}計`, monthly.half.plan, monthly.half.actual, monthly.half.lastYear, { total: true })}
        {monthly.fullYear
          ? row("full", "通期計", monthly.fullYear.plan, monthly.fullYear.actual, monthly.fullYear.lastYear, { total: true })
          : null}
      </Table>
      <ul className="mt-2 flex flex-col gap-1 text-xs text-muted">
        <li>予算は{laborBasis ? "期の 6 か月に均等割り（今の人件費から出す期）" : "担当月に均等割り"}、社内売上・社内外注は検収日の月、人件費はログの週（月曜）の月、社外支出は支払日の月で数えます。</li>
        <li>
          計画は「計画を確定」した時点の見込みを月に置いたもの（未検収のオーダーは締め切りの月、人件費の見込みは残りの日数で割る）。
          {monthly.planWithoutMonths ? "今の計画は月別を持たない形で確定されているため、月の計画は空欄です。確定し直すと月別が入ります。" : ""}
        </li>
        <li>
          {monthly.half.label}計の実績は上の PL と同じ数字です（予算は期の全額）。今月より後の月の実績は空欄にしています。
          {monthly.fullYear ? "" : "通期計は、もう片方の半期の期が登録されると出ます。"}前年は前の年の同じ月の実績（期が無ければ —）。
        </li>
      </ul>
    </>
  );
}
