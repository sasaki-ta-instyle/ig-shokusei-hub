/**
 * 職制 PL の表の行（design.md §16-1 の形）。ページと CSV で同じ行を使う。
 * 数字は lib/pl の結果をそのまま置くだけ（ここで式を作らない。差は lib/pl の diff）。
 */
import { diff, planResult, type BudgetBasisResult, type PlPlanSnapshot, type PlResult } from "@/lib/pl";

/** 予算の行の「中身」。期の予算の出し方（design.md §4-8 の仮説）で変わる。 */
export function budgetNote(basis: Pick<BudgetBasisResult, "kind" | "welfarePct" | "laborSharePct" | "missingSalary">): string {
  if (basis.kind === "ratio") return "担当会社の売上予算 × 一般比率の合計";
  if (basis.missingSalary) return "今の人件費から出す期だが、メンバーの報酬が未登録（0 で表示）";
  return `今の人件費（法定福利費 ${basis.welfarePct}% 込み）÷ 人件費の割合 ${basis.laborSharePct}%。会社はログの時間の比で分ける`;
}

export type PlRowValue = number | "unset";
export type PlRow =
  | { kind: "section"; label: string }
  | {
      kind: "line" | "total" | "profit";
      key: string;
      label: string;
      note: string;
      plan: PlRowValue | null;
      actual: PlRowValue;
      diff: number | null;
    };

const line = (
  kind: "line" | "total" | "profit",
  key: keyof PlResult | "externalSales",
  label: string,
  note: string,
  actual: PlResult,
  plan: PlResult | null,
): PlRow => {
  // 外部売上はまだ扱わない（0 固定）
  const a = key === "externalSales" ? 0 : actual[key];
  const p = plan === null ? null : key === "externalSales" ? 0 : plan[key];
  return { kind, key, label, note, plan: p, actual: a, diff: diff(a, p) };
};

export function plRows(
  actual: PlResult,
  snapshot: PlPlanSnapshot | null,
  unapproved: { hours: string; cost: string } | null,
  basis: Pick<BudgetBasisResult, "kind" | "welfarePct" | "laborSharePct" | "missingSalary">,
): PlRow[] {
  const plan = snapshot ? planResult(snapshot) : null;
  return [
    { kind: "section", label: "収入" },
    line("line", "budget", "予算", budgetNote(basis), actual, plan),
    line("line", "internalSales", "社内売上", "他の職制から受けたオーダー（検収済み）", actual, plan),
    line("line", "externalSales", "外部売上", "グループ外の契約（まだ扱っていないので 0）", actual, plan),
    line("total", "income", "収入の計", "", actual, plan),
    { kind: "section", label: "支出" },
    line(
      "line",
      "laborCost",
      "人件費",
      unapproved
        ? `承認済みのログの時間 × 単価（未承認 ${unapproved.hours}・${unapproved.cost} は入っていない）`
        : "承認済みのログの時間 × 単価",
      actual,
      plan,
    ),
    line("line", "internalOrders", "社内外注", "他の職制へのオーダー（検収済み）", actual, plan),
    line("line", "externalSpend", "社外支出", "グループ外の外注・ツール・機材（支払済み）", actual, plan),
    {
      kind: "line",
      key: "commonCost",
      label: "共通費の配賦",
      note: "人数比で配る予定（配り方と額は未決）",
      plan: "unset",
      actual: "unset",
      diff: null,
    },
    line("total", "expense", "支出の計", "共通費の配賦は含まない", actual, plan),
    line("profit", "profit", "職制の利益", "収入 − 支出", actual, plan),
  ];
}
