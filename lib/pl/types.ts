/**
 * lib/pl の入力型。DB の行をそのまま素直にした形（数値は number、日付は 'YYYY-MM-DD' 文字列）。
 * DB から組み立てるのは lib/pl/queries.ts。ここは DB を知らない。
 */
import type { BusinessType, ExpenseKind, ExpenseStatus } from "@/db/schema";

export type CompanyIn = {
  id: number;
  businessType: BusinessType;
  /** その期の売上予算（円）。未登録は 0。 */
  salesBudget: number;
};

/** その職制・その期の業態比率（%）。media は ratio の内数。 */
export type RatioIn = {
  businessType: BusinessType;
  ratioPct: number;
  mediaPct: number;
};

/** 担当表の 1 行（その職制・その期）。月は期の何か月目（1〜6）。 */
export type AssignmentIn = {
  companyId: number;
  startMonth: number;
  endMonth: number;
};

/** タスク（社内外注の判定に要る列だけ）。 */
export type TaskIn = {
  id: number;
  /** 依頼元 = タスクが属するプロジェクトの職制。 */
  requesterShokuseiId: number;
  /** 受け手職制。null = 自職制内。 */
  receiverShokuseiId: number | null;
  /** プロジェクトの会社（会社別内訳に使う）。 */
  companyId: number | null;
  orderAmount: number | null;
  acceptedAt: string | null;
  /** 締め切り 'YYYY-MM-DD'。未検収のオーダーを月別の計画に置く月に使う。 */
  dueDate: string | null;
  /** 中止したタスク（status = canceled）。未検収なら約束済みに数えない。 */
  canceled: boolean;
};

export type WorkLogIn = {
  memberId: number;
  shokuseiId: number;
  companyId: number | null;
  /** 週の月曜 'YYYY-MM-DD'。 */
  weekStart: string;
  hours: number;
  /** hours のうち残業（0.5 刻み、hours 以下）。 */
  overtimeHours: number;
};

export type ExpenseIn = {
  shokuseiId: number;
  companyId: number | null;
  kind: ExpenseKind;
  status: ExpenseStatus;
  amount: number;
  /** 支払日（予定日）'YYYY-MM-DD'。月別に分ける月。 */
  spentOn: string;
  /** 職制インフラ（毎月）から作った行（lib/pl/shokusei-tools.ts）。登録した社外支出は省略。 */
  recurringTool?: true;
  /** 社員以外の人の単価から作った行（lib/pl/staff-pay.ts）。登録した社外支出は省略。 */
  staffPay?: true;
};

/** 会社 id が無い行（グループ全体向けなど）の内訳キー。 */
export const NO_COMPANY = "none" as const;
export type CompanyKey = number | typeof NO_COMPANY;
