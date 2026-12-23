/**
 * アーカイブしたものの削除で、消せないときの文言を作る純関数（lib/archive-delete.ts から使う。テストは tests/archive-delete.test.ts）。
 */
export type ArchivedKind = "shokusei" | "company" | "brand" | "member" | "talentMetric" | "project";

export const KIND_LABEL: Record<ArchivedKind, string> = {
  shokusei: "職制",
  company: "会社",
  brand: "ブランド・プロジェクト",
  member: "メンバー",
  talentMetric: "指標",
  project: "プロジェクト",
};

/** 外部キーで参照している表 → 画面の呼び名。知らない表は「ほかの記録」。 */
const REFERENCE_LABEL: Readonly<Record<string, string>> = {
  shokusei_rates: "社内外注の単価",
  brands: "ブランド・プロジェクト",
  company_budgets: "売上予算",
  company_sales_actuals: "売上の実績",
  ratios: "業態比率",
  company_shokusei_ratios: "会社 × 職制の比率",
  assignments: "担当表",
  members: "メンバー（主な職制・上長）",
  member_shokusei: "メンバーの兼務",
  projects: "プロジェクト",
  project_members: "プロジェクトのメンバー",
  project_agency: "代行",
  project_proposals: "プロジェクトの提案",
  project_agency_rates: "代行の率（給与の負担）",
  tasks: "タスク",
  meetings: "議事録",
  work_logs: "ログ",
  expenses: "社外支出",
  plan_snapshots: "確定した目標",
  grade_changes: "グレードの履歴",
  employment_changes: "雇用区分の履歴",
  compensation_records: "報酬の履歴",
  member_allowances: "手当",
  member_tools: "個人のツール",
  shokusei_tools: "職制インフラ",
  talent_metric_values: "タレントの指標の値",
  lead_notes: "上長メモ",
  r360_cycles: "360度評価",
  r360_cycle_people: "360度評価",
  r360_assignments: "360度評価",
  goal_sheets: "目標シート",
  goal_period_closures: "目標シートの締め",
};

export function referenceLabel(table: string | null | undefined): string {
  if (table && Object.hasOwn(REFERENCE_LABEL, table)) return REFERENCE_LABEL[table];
  return "ほかの記録";
}

type PgErrorLike = { code?: string; table?: string; detail?: string; cause?: PgErrorLike };

/** 外部キー違反（23503）なら、参照している表の名前を返す。それ以外は null。 */
export function referencingTable(err: unknown): string | null | undefined {
  const e = err as PgErrorLike | null;
  const pg = e?.code === "23503" ? e : e?.cause?.code === "23503" ? e.cause : null;
  if (!pg) return null;
  return pg.table ?? /from table "([a-z0-9_]+)"/.exec(pg.detail ?? "")?.[1] ?? undefined;
}

/** 外部キー違反を、利用者向けの文言に。 */
export function blockedMessage(kind: ArchivedKind, table: string | undefined): string {
  return `この${KIND_LABEL[kind]}は${referenceLabel(table)}で使われているため削除できません。アーカイブのままにしておいてください`;
}
