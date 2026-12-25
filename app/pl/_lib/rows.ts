/**
 * 職制 PL の表の行（design.md §16-1 の形）。ページと CSV で同じ行を使う。
 * 数字は lib/pl の結果をそのまま置くだけ（ここで式を作らない。差は lib/pl の diff）。
 */
import { diff, planLineComparable, planResult, type BudgetBasisResult, type PlPlanResult, type PlPlanSnapshot, type PlResult } from "@/lib/pl";
import { plKeyVisible } from "./visibility";

/** 予算の出し方の入力（companyRatio は labor の期の会社 × 職制の比率。省略は未確定扱い）。 */
export type BudgetNoteBasis = Pick<BudgetBasisResult, "kind" | "welfarePct" | "laborSharePct" | "missingSalary"> & {
  companyRatio?: BudgetBasisResult["companyRatio"];
};

/** 予算の行の「中身」。期の予算の出し方（design.md §4-8 の仮説）で変わる。 */
export function budgetNote(basis: BudgetNoteBasis): string {
  if (basis.kind === "ratio") return "担当会社の売上予算 × 一般比率の合計";
  if (basis.companyRatio?.decided) return "会社の売上予算 × 比率（期初に今の人件費から決めた）＋ グループ本体の負担（固定額）";
  if (basis.missingSalary) return "今の人件費から出す期だが、メンバーの報酬が未登録（0 で表示）";
  return `今の人件費（給与・個人インフラ、法定福利費 ${basis.welfarePct}% 込み）÷ 人件費の割合 ${basis.laborSharePct}%。会社はログの時間の比で分ける`;
}

/**
 * "hidden" = 見る人に出さない円（cost.viewTotal なし。人件費と、引き算で人件費が出る項目。visibility.ts）。
 * "none" = この行の目標が無い（社員以外の人件費・代行売上を分けていない確定。lib/pl/plan.ts）。
 */
export type PlRowValue = number | "unset" | "hidden" | "none";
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
  plan: PlPlanResult | null,
): PlRow => {
  // 外部売上はまだ扱わない（0 固定）
  const a = key === "externalSales" ? 0 : actual[key];
  const p = plan === null ? null : key === "externalSales" ? 0 : plan[key];
  const comparable = plan !== null && p !== null && planLineComparable(plan, key);
  return { kind, key, label, note, plan: plan === null ? null : (p ?? "none"), actual: a, diff: comparable ? diff(a, p) : null };
};

/** 行の金額を伏せる（計画が無い行は空欄のまま）。 */
function hideAmounts(r: PlRow): PlRow {
  return r.kind === "section" ? r : { ...r, plan: r.plan === null ? null : "hidden", actual: "hidden", diff: null };
}

/** 代行売上の行の「中身」。missingMonths は売上の実績が未入力の終わった月の表示（無ければ空）。 */
export function agencyNote(input: { hasContracts: boolean; missingMonths: readonly string[]; legacyPlan: boolean; hidden: boolean }): string {
  return [
    "代行のプロジェクトの毎月の額（グループ会社の売上の実績 × 率、メビウス製薬・イルムスジャパンが負担する給与の率）",
    input.hasContracts ? null : "この職制に代行のプロジェクトは無い",
    input.missingMonths.length > 0 ? `売上の実績が未入力の月（0 円で数えている）：${input.missingMonths.join("・")}` : null,
    input.legacyPlan ? "目標は代行売上の行ができる前に確定したため無い" : null,
    input.hidden ? "給与の負担が入るため、円は職制長・上長が見られます" : null,
  ]
    .filter((x) => x !== null)
    .join("。");
}

/**
 * labor：人件費の出し方。show = false（cost.viewTotal なし）なら、人件費と引き算で人件費が出る行（visibility.ts）の円を "hidden" にして、人件費の行には時間だけを書く。
 * agencyLaborDerived = 代行売上に給与の負担が入る職制か（visibility.ts。true なら show = false の人に代行売上と収入の計も伏せる）。
 */
export function plRows(
  actual: PlResult,
  snapshot: PlPlanSnapshot | null,
  unapproved: { hours: string; cost: string | null } | null,
  basis: BudgetNoteBasis,
  labor: { show: boolean; hours: string; missingWage: boolean; expensedHours?: string | null; agencyLaborDerived: boolean },
  /** 社外支出のうち職制インフラ（毎月）の使った分（表示用の文字。無ければ null・省略）。 */
  recurringToolPaid?: string | null,
  /** 代行の契約があるか・売上の実績が未入力の月（表示用）。省略は代行なし。 */
  agency?: { hasContracts: boolean; missingMonths: readonly string[] },
  /** 社員以外の人件費のうち、単価から自動で入れた使った分（表示用の文字。無ければ null・省略）。 */
  staffPayPaid?: string | null,
): PlRow[] {
  const view = { showLabor: labor.show, agencyLaborDerived: labor.agencyLaborDerived };
  const plan = snapshot ? planResult(snapshot) : null;
  // 社員以外の人件費を分ける前の確定（version 1・2）
  const legacyPlan = plan !== null && plan.staffLaborCost === null;
  const laborNote = [
    `承認済みのログ ${labor.hours} を、書いた人の給与から出した時給（残業は割増）と、個人インフラ（手当・ツール）を時間あたりにした額で数える（法定福利費は給与・家賃補助・交通費に掛ける）`,
    labor.expensedHours ? `うち ${labor.expensedHours} は社長・社員以外（アルバイト・派遣・業務委託）の時間で、社員以外の人件費で持つので 0 円` : null,
    unapproved ? `未承認 ${unapproved.hours}${unapproved.cost ? `・${unapproved.cost}` : ""} は入っていない` : null,
    labor.missingWage ? "時給なしの人のログは円に入っていない" : null,
    labor.show ? null : "円は職制長・上長が見られます",
  ]
    .filter((x) => x !== null)
    .join("。");
  const rows: PlRow[] = [
    { kind: "section", label: "収入" },
    line("line", "budget", "予算", budgetNote(basis), actual, plan),
    line("line", "internalSales", "社内売上", "他の職制から受けたオーダー（検収済み）", actual, plan),
    line(
      "line",
      "agencySales",
      "代行売上",
      agencyNote({
        hasContracts: agency?.hasContracts ?? false,
        missingMonths: agency?.missingMonths ?? [],
        legacyPlan: plan !== null && plan.agencySales === null,
        hidden: !plKeyVisible("agencySales", view),
      }),
      actual,
      plan,
    ),
    line("line", "externalSales", "外部売上", "グループ外の契約（まだ扱っていないので 0）", actual, plan),
    line("total", "income", "収入の計", "", actual, plan),
    { kind: "section", label: "支出" },
    line("line", "laborCost", "人件費", laborNote, actual, plan),
    line(
      "line",
      "staffLaborCost",
      "社員以外の人件費",
      [
        "派遣・業務委託・アルバイト・社長（支払済み）。主な職制がこの職制の社員以外の人は、入退社で入れた時給・月額から自動で入る。それ以外は社外支出の種類「派遣・業務委託・アルバイト・社長」で入れる",
        staffPayPaid && labor.show ? `うち時給・月額から ${staffPayPaid}` : null,
        legacyPlan ? "目標は分ける前に確定したため無い" : null,
        labor.show ? null : "円は職制長・上長が見られます",
      ]
        .filter((x) => x !== null)
        .join("。"),
      actual,
      plan,
    ),
    line("line", "internalOrders", "社内外注", "他の職制へのオーダー（検収済み）", actual, plan),
    line(
      "line",
      "externalSpend",
      "社外支出",
      [
        `グループ外の外注・ツール・機材（支払済み）${recurringToolPaid && labor.show ? `。うち職制インフラ（毎月）${recurringToolPaid}` : ""}`,
        legacyPlan ? "目標は派遣・業務委託・アルバイト・社長を含む（分ける前に確定）ため、差は出さない" : null,
      ]
        .filter((x) => x !== null)
        .join("。"),
      actual,
      plan,
    ),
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
  return rows.map((r) => (r.kind === "section" || plKeyVisible(r.key, view) ? r : hideAmounts(r)));
}
