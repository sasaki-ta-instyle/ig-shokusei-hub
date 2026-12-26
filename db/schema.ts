/**
 * ig-shokusei-hub のデータモデル（正本: docs/spec.md §2）。
 * 段階 2（プロジェクト・タスク・議事録）・段階 3（ログ・台帳・PL）の分も含めて全テーブルをここに置く。
 * 金額 = integer（円）、時間 = numeric(6,1)（Drizzle では string で返る。数値化は lib/pl/queries.ts で行う）。
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

// ─── enum ────────────────────────────────────────────────────────────

/** 業態。表示名と並び順は lib/master-labels.ts（other は「未分類」）。 */
export const businessTypeEnum = pgEnum("business_type", [
  "cosme",
  "food",
  "apparel",
  "consult",
  "media",
  "invest",
  "other",
]);
/** 実務の役割。管理者かどうかは members.is_admin で別に持つ（管理者も実務では職制長などとして動く）。 */
export const memberRoleEnum = pgEnum("member_role", ["chief", "lead", "member"]);
/** プロジェクトのステータス。表示名・色は lib/status.ts が唯一の定義。 */
export const projectStatusEnum = pgEnum("project_status", [
  "todo",
  "waiting",
  "progress",
  "ok",
  "caution",
  "danger",
  "archived",
]);
export const taskStatusEnum = pgEnum("task_status", ["todo", "doing", "review", "done", "returned", "canceled"]);
export const judgementEnum = pgEnum("judgement", ["above", "meet", "below"]);
export const expenseKindEnum = pgEnum("expense_kind", [
  "outsource",
  "tool",
  "equipment",
  "media",
  "other",
  /** 派遣・業務委託・アルバイト・社長（雇用区分が社員以外とグレード I）。人件費ではなく社外支出で持つ人の費用。 */
  "staff",
]);
export const expenseStatusEnum = pgEnum("expense_status", ["planned", "committed", "paid"]);
/** プロジェクトの提案の状態（lib/proposals.ts）。pending = 返事待ち、approved = 始めた（project_id あり）、declined = 見送り（理由あり）、withdrawn = 取り下げ。 */
export const proposalStatusEnum = pgEnum("proposal_status", ["pending", "approved", "declined", "withdrawn"]);
/** 職制の予算の出し方。ratio = 売上予算 × 一般比率、labor = 今の人件費（法定福利費込み）÷ 人件費の割合（design.md §4-8 の仮説）。 */
export const budgetBasisEnum = pgEnum("budget_basis", ["ratio", "labor"]);
/**
 * 代行（プロジェクトのテンプレート）の数え方（lib/pl/agency.ts）。
 * sales_pct = 会社の月の売上の実績 × 率、salary_share = メンバーの月収 × 負担の率（会社がその人の給与の一部を負担する）。
 */
export const agencyBasisEnum = pgEnum("agency_basis", ["sales_pct", "salary_share"]);
/** タレント指標の単位・数える区切り・見られる範囲（表示名と判定は lib/talent/metrics.ts）。 */
export const talentUnitEnum = pgEnum("talent_unit", ["percent", "count", "score", "days", "hours", "ratio"]);
export const talentGranularityEnum = pgEnum("talent_granularity", ["month", "half", "year"]);
export const talentVisibilityEnum = pgEnum("talent_visibility", ["all", "line", "lead_only"]);

export type BusinessType = (typeof businessTypeEnum.enumValues)[number];
export type MemberRole = (typeof memberRoleEnum.enumValues)[number];
export type ProjectStatus = (typeof projectStatusEnum.enumValues)[number];
export type TaskStatus = (typeof taskStatusEnum.enumValues)[number];
export type Judgement = (typeof judgementEnum.enumValues)[number];
export type ExpenseKind = (typeof expenseKindEnum.enumValues)[number];
export type ExpenseStatus = (typeof expenseStatusEnum.enumValues)[number];
export type ProposalStatus = (typeof proposalStatusEnum.enumValues)[number];
export type AgencyBasis = (typeof agencyBasisEnum.enumValues)[number];
export type TalentUnit = (typeof talentUnitEnum.enumValues)[number];
export type TalentGranularity = (typeof talentGranularityEnum.enumValues)[number];
export type TalentVisibility = (typeof talentVisibilityEnum.enumValues)[number];

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const archivedAt = () => timestamp("archived_at", { withTimezone: true });

// ─── マスタ ──────────────────────────────────────────────────────────

export const periods = pgTable(
  "periods",
  {
    id: serial("id").primaryKey(),
    code: text("code").notNull().unique(), // '2026H2'
    label: text("label").notNull(), // '2026 下期'
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    isCurrent: boolean("is_current").notNull().default(false),
    /** 予算の出し方（期で 1 つ）。 */
    budgetBasis: budgetBasisEnum("budget_basis").notNull().default("ratio"),
    /** 法定福利費の率（給与に対する %、会社負担分）。labor の予算と、一般比率との比べに使う。 */
    welfarePct: numeric("welfare_pct", { precision: 5, scale: 2 }).notNull().default("15"),
    /** 人件費の割合（予算のうち人件費が占める %、全職制で同じ）。予算 = 人件費（込み）÷ この割合。 */
    laborSharePct: numeric("labor_share_pct", { precision: 5, scale: 2 }).notNull().default("50"),
    /** 目標シートの入力期限（期で 1 つ。任意）。無い期は毎朝の通知に目標シートの未入力を出さない（lib/notify/providers/goals.ts）。 */
    goalDueDate: date("goal_due_date"),
  },
  (t) => [
    check("periods_welfare_range", sql`${t.welfarePct} >= 0 and ${t.welfarePct} <= 100`),
    check("periods_labor_share_range", sql`${t.laborSharePct} > 0 and ${t.laborSharePct} <= 100`),
  ],
);

/** 勤務ルール（適用日ごと）。時給の計算に使う（lib/pl/wage.ts）。 */
export const workRules = pgTable(
  "work_rules",
  {
    id: serial("id").primaryKey(),
    effectiveOn: date("effective_on").notNull().unique(),
    /** 'HH:MM'。 */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    breakMinutes: integer("break_minutes").notNull(),
    /** 月の固定残業時間（月収に含まれる残業）。 */
    fixedOvertimeHours: numeric("fixed_overtime_hours", { precision: 5, scale: 1 }).notNull(),
    /** 残業の割増（1.25 など）。 */
    overtimePremium: numeric("overtime_premium", { precision: 4, scale: 2 }).notNull(),
    /** 夏期休暇（年に何日。平日に取る前提で営業日から引く）。 */
    summerLeaveDays: integer("summer_leave_days").notNull().default(3),
    /** 年末年始休暇の始まりと終わり（'MM-DD'、終わりを含む）。この間の平日は営業日から外す。 */
    yearEndFrom: text("year_end_from").notNull().default("12-29"),
    yearEndTo: text("year_end_to").notNull().default("01-03"),
  },
  (t) => [
    check("work_rules_time_format", sql`${t.startTime} ~ '^[0-2][0-9]:[0-5][0-9]$' and ${t.endTime} ~ '^[0-2][0-9]:[0-5][0-9]$'`),
    check("work_rules_order", sql`${t.endTime} > ${t.startTime}`),
    check("work_rules_break", sql`${t.breakMinutes} >= 0`),
    check("work_rules_fixed_ot", sql`${t.fixedOvertimeHours} >= 0`),
    check("work_rules_premium", sql`${t.overtimePremium} >= 1`),
    check("work_rules_summer_leave", sql`${t.summerLeaveDays} >= 0`),
    check("work_rules_year_end_format", sql`${t.yearEndFrom} ~ '^[01][0-9]-[0-3][0-9]$' and ${t.yearEndTo} ~ '^[01][0-9]-[0-3][0-9]$'`),
  ],
);

export const shokusei = pgTable("shokusei", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  color: text("color").notNull().default("default"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Notion に写すか（lib/notion。docs/spec.md §13）。写す職制ごとに Notion の DB を分ける。管理 → 職制と単価 で決める。 */
  notionSync: boolean("notion_sync").notNull().default(false),
  archivedAt: archivedAt(),
});

export const shokuseiRates = pgTable(
  "shokusei_rates",
  {
    id: serial("id").primaryKey(),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    periodId: integer("period_id")
      .notNull()
      .references(() => periods.id),
    hourlyRate: integer("hourly_rate").notNull(),
  },
  (t) => [
    unique("shokusei_rates_shokusei_period_uq").on(t.shokuseiId, t.periodId),
    check("shokusei_rates_rate_nonneg", sql`${t.hourlyRate} >= 0`),
  ],
);

export const companies = pgTable("companies", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  businessType: businessTypeEnum("business_type").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** 会社DB に毎朝写すタスク表（Google スプレッドシート）の ID。null = 会社DB を出さない（spec「会社DB」・lib/sheets/）。 */
  taskSheetId: text("task_sheet_id"),
  /** 会社DB の並び（サイドバーの「会社 DB」。小さい順、同じなら sort_order）。会社の並び順とは別に決める。 */
  dbSortOrder: integer("db_sort_order").notNull().default(0),
  /**
   * 会社DB を見られる職制（自職制＝主な職制か兼務がどれかに入っている社員）。空 = ログインしている社員は全員。
   * 管理者（管理者として見ているとき）と代表は空でなくても見られる（lib/authz の company.view）。
   */
  dbViewerShokuseiIds: integer("db_viewer_shokusei_ids").array().notNull().default(sql`'{}'::integer[]`),
  /**
   * 会社DB で職制の書かれていないプロジェクトの職制（表に職制の欄が無いガントチャート形式など）。null = 空のまま。
   * 職制が書かれているプロジェクトには使わない（一致しなくても置き換えない）。lib/sheets/sync.ts の resolveSheet。
   */
  dbDefaultShokuseiId: integer("db_default_shokusei_id").references(() => shokusei.id, { onDelete: "set null" }),
  archivedAt: archivedAt(),
});

/**
 * ブランド・プロジェクト（会社の下の 1 段。組織図の「会社/ブランド/プロジェクト」）。
 * プロジェクトは会社を選んだうえで、その会社のブランドを 1 つ選べる（projects.brand_id、任意）。
 */
export const brands = pgTable(
  "brands",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: archivedAt(),
  },
  (t) => [unique("brands_company_name_uq").on(t.companyId, t.name)],
);

export const companyBudgets = pgTable(
  "company_budgets",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id),
    periodId: integer("period_id")
      .notNull()
      .references(() => periods.id),
    salesBudget: integer("sales_budget").notNull(),
  },
  (t) => [
    unique("company_budgets_company_period_uq").on(t.companyId, t.periodId),
    check("company_budgets_nonneg", sql`${t.salesBudget} >= 0`),
  ],
);

/**
 * 会社の月ごとの売上の実績（円）。month は月の 1 日。入れていない月は行が無い（0 と入れた月とは別）。
 * 代行（数え方 sales_pct）の代行売上の元（lib/pl/agency.ts）。売上予算と同じく管理者が入れ、職制長は閲覧だけ。上長・メンバーには出さない。
 */
export const companySalesActuals = pgTable(
  "company_sales_actuals",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id),
    month: date("month").notNull(),
    amount: integer("amount").notNull(),
    /** 最後に保存した人。 */
    createdBy: integer("created_by").references(() => members.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("company_sales_actuals_company_month_uq").on(t.companyId, t.month),
    check("company_sales_actuals_nonneg", sql`${t.amount} >= 0`),
    check("company_sales_actuals_month_first", sql`extract(day from ${t.month}) = 1`),
  ],
);

export const ratios = pgTable(
  "ratios",
  {
    id: serial("id").primaryKey(),
    businessType: businessTypeEnum("business_type").notNull(),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    periodId: integer("period_id")
      .notNull()
      .references(() => periods.id),
    ratioPct: numeric("ratio_pct", { precision: 5, scale: 2 }).notNull(),
    mediaPct: numeric("media_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  },
  (t) => [
    unique("ratios_type_shokusei_period_uq").on(t.businessType, t.shokuseiId, t.periodId),
    check("ratios_range", sql`${t.ratioPct} >= 0 and ${t.ratioPct} <= 100`),
    check("ratios_media_le_ratio", sql`${t.mediaPct} >= 0 and ${t.mediaPct} <= ${t.ratioPct}`),
  ],
);

/**
 * 会社 × 職制の比率（期ごと）。予算の出し方が labor の期の予算 = Σ 会社の売上予算 × ratio_pct ＋ Σ fixed_amount（lib/pl/company-ratio.ts）。
 * 期初に今の人件費（laborBudget の会社別の額）から決めて保存する。売上予算が 0 の会社は比率が出せないので fixed_amount（グループ本体の負担）で持つ。
 * 1 行は ratio_pct と fixed_amount のどちらか一方だけ。
 */
export const companyShokuseiRatios = pgTable(
  "company_shokusei_ratios",
  {
    id: serial("id").primaryKey(),
    periodId: integer("period_id")
      .notNull()
      .references(() => periods.id),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id),
    /** 売上予算に対する %（小数 8 桁）。 */
    ratioPct: numeric("ratio_pct", { precision: 12, scale: 8 }),
    /** 固定額（円）。売上予算が 0 の会社の分。 */
    fixedAmount: integer("fixed_amount"),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
    decidedBy: integer("decided_by").references((): AnyPgColumn => members.id),
  },
  (t) => [
    unique("company_shokusei_ratios_period_shokusei_company_uq").on(t.periodId, t.shokuseiId, t.companyId),
    check("company_shokusei_ratios_one_of", sql`(${t.ratioPct} is not null) <> (${t.fixedAmount} is not null)`),
    check("company_shokusei_ratios_ratio_nonneg", sql`${t.ratioPct} is null or ${t.ratioPct} >= 0`),
    check("company_shokusei_ratios_fixed_nonneg", sql`${t.fixedAmount} is null or ${t.fixedAmount} >= 0`),
  ],
);

/** 担当表。月は期の何か月目（1〜6）。 */
export const assignments = pgTable(
  "assignments",
  {
    id: serial("id").primaryKey(),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id),
    periodId: integer("period_id")
      .notNull()
      .references(() => periods.id),
    startMonth: integer("start_month").notNull().default(1),
    endMonth: integer("end_month").notNull().default(6),
  },
  (t) => [
    check(
      "assignments_month_range",
      sql`${t.startMonth} between 1 and 6 and ${t.endMonth} between 1 and 6 and ${t.startMonth} <= ${t.endMonth}`,
    ),
  ],
);

// ─── メンバー・認証 ───────────────────────────────────────────────────

export const members = pgTable(
  "members",
  {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  email: text("email").unique(),
  role: memberRoleEnum("role").notNull().default("member"),
  /** 管理者（マスタ編集・全職制の閲覧）。管理者の人は「管理者として見る ⇄ 役割で見る」を切り替えられる（lib/session.ts）。 */
  isAdmin: boolean("is_admin").notNull().default(false),
  /**
   * 代表（評価面談で全員のページを見る人）。見るだけで、入力・承認・マスタ編集はできない（lib/authz の isOwner）。
   * 人のページの報酬・指標・360度評価・上長メモ・ダッシュボードを全員分見られ、畳んだところは開いた状態で出る。
   */
  isOwner: boolean("is_owner").notNull().default(false),
  /**
   * プロジェクトを作れるメンバー（役割がメンバーの人だけに効く。職制長・上長・管理者はもともと作れる）。
   * 作れるのは在籍する職制のプロジェクトだけで、見える範囲はメンバーのまま（lib/authz の project.create）。
   */
  canCreateProject: boolean("can_create_project").notNull().default(false),
  /**
   * 労務・総務のメンバー（入退社 /onoff・アカウント・貸与物を扱える）。管理者（管理者として見ているとき）はもともと扱える。代表の見え方では効かない（lib/authz の onoff.use）。
   */
  isBackoffice: boolean("is_backoffice").notNull().default(false),
  /**
   * 外部の人（外部コンサル・派遣・業務委託で、社内のアカウントを持たない人）。管理者が Gmail などのアドレスを登録し、Google ログインで入る。
   * 見るだけで、見られるのは external_access で指定した職制DB・会社DB のうち本人が関わるプロジェクトとタスクだけ（lib/authz の EXTERNAL_RULES）。
   * 社員の集計（メンバー一覧・360・目標・PL・台帳・通知・組織図・選択肢）には入れない（lib/members/scope.ts）。役割はメンバー・管理者などの印は持たない。
   */
  isExternal: boolean("is_external").notNull().default(false),
  /** 外部の人の有効期限（この日まで入れる。日本時間）。null = 期限なし。社員には使わない。過ぎたら既存のセッションも次のリクエストで弾く。 */
  externalExpiresOn: date("external_expires_on"),
  /** Slack のユーザー ID（毎朝の Slack DM の送り先。lib/notify）。null なら送るときにメールアドレスで Slack から引いて覚える。 */
  slackUserId: text("slack_user_id"),
  primaryShokuseiId: integer("primary_shokusei_id").references(() => shokusei.id),
  /** 上長（ログの承認・台帳とタレントを見る上長ライン）。三人組（360度評価の組）とは別。 */
  leadMemberId: integer("lead_member_id").references((): AnyPgColumn => members.id),
  passwordHash: text("password_hash").notNull(),
  /** 予定を Google カレンダー等に出す iCal フィードの秘密トークン（/api/calendar/feed/<token>）。null = 未発行。 */
  calendarFeedToken: text("calendar_feed_token").unique(),
  /** Google カレンダー読み取り用の refresh token（lib/secret-box.ts で暗号化した文字列）。null = 未接続。 */
  googleRefreshToken: text("google_refresh_token"),
  color: text("color").notNull().default("default"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** 入社日（タレント：基本情報）。 */
  hireDate: date("hire_date"),
  /** 生年月日（タレント：詳細。画面には年齢として出す）。 */
  birthDate: date("birth_date"),
  /** MBTI（タレント：詳細）。INTJ / INTJ-A の形（lib/talent/mbti.ts）。 */
  mbti: text("mbti"),
  archivedAt: archivedAt(),
  },
  // Google ログインは lower(email) で照合するので、大文字・小文字違いの重複を DB で止める
  (t) => [
    uniqueIndex("members_email_lower_uq").on(sql`lower(${t.email})`),
    // 外部の人は役割・管理者・代表・労務・作れる印を持たない（画面の検証が漏れても DB で止める）
    check(
      "members_external_plain",
      sql`not ${t.isExternal} or (${t.role} = 'member' and not ${t.isAdmin} and not ${t.isOwner} and not ${t.isBackoffice} and not ${t.canCreateProject})`,
    ),
    check("members_external_expires", sql`${t.isExternal} or ${t.externalExpiresOn} is null`),
  ],
);

/**
 * 外部の人が見てよい範囲（1 行 = 職制DB 1 つか会社DB 1 つ）。この中でも、本人が関わるプロジェクトとタスクだけを見る（lib/authz の EXTERNAL_RULES）。
 * 社員の行は置かない（保存処理が外部の人だけに書く）。
 */
export const externalAccess = pgTable(
  "external_access",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    shokuseiId: integer("shokusei_id").references(() => shokusei.id, { onDelete: "cascade" }),
    companyId: integer("company_id").references(() => companies.id, { onDelete: "cascade" }),
  },
  (t) => [
    check("external_access_one_target", sql`(${t.shokuseiId} is null) <> (${t.companyId} is null)`),
    uniqueIndex("external_access_shokusei_uq").on(t.memberId, t.shokuseiId).where(sql`${t.shokuseiId} is not null`),
    uniqueIndex("external_access_company_uq").on(t.memberId, t.companyId).where(sql`${t.companyId} is not null`),
  ],
);

/** 兼務。 */
export const memberShokusei = pgTable(
  "member_shokusei",
  {
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.shokuseiId] })],
);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  memberId: integer("member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// ─── プロジェクト・タスク・議事録（段階 2） ───────────────────────────

export const projects = pgTable("projects", {
  id: serial("id").primaryKey(),
  shokuseiId: integer("shokusei_id")
    .notNull()
    .references(() => shokusei.id),
  companyId: integer("company_id").references(() => companies.id),
  /** ブランド・プロジェクト。company_id の会社のブランドだけ（保存時に lib/brand-rule.ts で確かめる）。null = なし。 */
  brandId: integer("brand_id").references(() => brands.id),
  name: text("name").notNull(),
  /** 一覧・ページで名前の前に出すアイコン（lib/item-icons.ts の ITEM_ICONS のキー）。null はアイコンなし。 */
  icon: text("icon"),
  status: projectStatusEnum("status").notNull().default("todo"),
  kgi: text("kgi"),
  kgiMeasureAt: date("kgi_measure_at"),
  kgiResult: text("kgi_result"),
  startDate: date("start_date"),
  endDate: date("end_date"),
  url: text("url"),
  progressNote: text("progress_note"),
  /** BlockNote のドキュメント（段階 2 で入れる）。 */
  body: jsonb("body"),
  isPrivate: boolean("is_private").notNull().default(false),
  ownerMemberId: integer("owner_member_id").references(() => members.id),
  /** 予算時間（時間で持つ。円は時給から後ろで出す）。null = 未設定。 */
  budgetHours: numeric("budget_hours", { precision: 7, scale: 1 }),
  /**
   * 会社DB とつなぐ線（仮想プロジェクト。spec §11「職制DB とつなぐ」）：company_id の会社の会社DB の PJ ID。null = つないでいない。
   * 名前・開始・終了は毎回の読み込みで会社DB に合わせる（lib/sheets/link-plan.ts）。主・予算時間・KGI は職制DB のもの。
   */
  sheetPjId: text("sheet_pj_id"),
  /** 会社DB から外れた日（PJ ID が消えた・職制が変わった・アーカイブした）。入っていれば線は切れていて、履歴として残る。 */
  sheetUnlinkedAt: date("sheet_unlinked_at"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdBy: integer("created_by")
    .notNull()
    .references(() => members.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  archivedAt: archivedAt(),
}, (t) => [
  index("projects_shokusei_idx").on(t.shokuseiId),
  check("projects_budget_hours_nonneg", sql`${t.budgetHours} is null or ${t.budgetHours} >= 0`),
  check("projects_sheet_company", sql`${t.sheetPjId} is null or ${t.companyId} is not null`),
  // 同じ会社の同じ PJ ID につながる有効な仮想プロジェクトは 1 つだけ
  uniqueIndex("projects_sheet_link_uq")
    .on(t.companyId, t.sheetPjId)
    .where(sql`${t.sheetPjId} is not null and ${t.sheetUnlinkedAt} is null and ${t.archivedAt} is null`),
]);

export const projectMembers = pgTable(
  "project_members",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.memberId] })],
);

/**
 * 代行（プロジェクトのテンプレート）。行があるプロジェクトが代行で、プロジェクトと 1 対 1。
 * 代行の相手の会社はプロジェクトの会社（projects.company_id。代行のあいだは空にできない）、数える月はプロジェクトの開始日〜終了日。
 * 率は project_agency_rates（適用日ごとの履歴）。毎月の代行売上は lib/pl/agency.ts が出す。
 */
export const projectAgency = pgTable("project_agency", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  basis: agencyBasisEnum("basis").notNull(),
  createdBy: integer("created_by").references(() => members.id),
  createdAt: createdAt(),
});

/**
 * 代行の率（%）。適用日から、同じ相手（sales_pct は member_id = null、salary_share はメンバーごと）の次の行の前日まで効く。
 * 月の率はその月の月末時点で効いている行。やめるときは 0 の行を足す（過去の月を書き換えない）。
 */
export const projectAgencyRates = pgTable(
  "project_agency_rates",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projectAgency.projectId, { onDelete: "cascade" }),
    /** salary_share の負担するメンバー。sales_pct は null。 */
    memberId: integer("member_id").references(() => members.id),
    effectiveOn: date("effective_on").notNull(),
    ratePct: numeric("rate_pct", { precision: 5, scale: 2 }).notNull(),
    createdBy: integer("created_by").references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("project_agency_rates_company_uq").on(t.projectId, t.effectiveOn).where(sql`${t.memberId} is null`),
    uniqueIndex("project_agency_rates_member_uq").on(t.projectId, t.memberId, t.effectiveOn).where(sql`${t.memberId} is not null`),
    check("project_agency_rates_range", sql`${t.ratePct} >= 0 and ${t.ratePct} <= 100`),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    parentTaskId: integer("parent_task_id").references((): AnyPgColumn => tasks.id, {
      onDelete: "cascade",
    }),
    title: text("title").notNull(),
    /** タイトルの前に出すアイコン（lib/item-icons.ts の ITEM_ICONS のキー）。null はアイコンなし。 */
    icon: text("icon"),
    assigneeMemberId: integer("assignee_member_id").references(() => members.id),
    startDate: date("start_date"),
    dueDate: date("due_date"),
    completedAt: date("completed_at"),
    status: taskStatusEnum("status").notNull().default("todo"),
    kpi: text("kpi"),
    estimatedHours: numeric("estimated_hours", { precision: 6, scale: 1 }),
    judgement: judgementEnum("judgement"),
    judgementReason: text("judgement_reason"),
    /** 社内外注の受け手職制。null = 自職制内のタスク。依頼元 = projects.shokusei_id。 */
    receiverShokuseiId: integer("receiver_shokusei_id").references(() => shokusei.id),
    /** 合意金額（円）。 */
    orderAmount: integer("order_amount"),
    /** 検収日。検収済みで支払い確定。受けた（received_at あり）オーダーだけ検収できる。 */
    acceptedAt: date("accepted_at"),
    /**
     * 返事（lib/order-response.ts の orderResponseOf）：受け手の職制が「受ける」と受けた日。
     * 依頼元が金額・受け手・締め切りを変えると空に戻る（返事待ち）。
     */
    receivedAt: date("received_at"),
    /** 受け手が「相談する」で返した日とひとこと。受けるか、依頼元が頼み直すと空に戻る。 */
    returnedAt: date("returned_at"),
    returnNote: text("return_note"),
    /** 返事待ちになった日（頼んだ日・頼み直した日）。返事の期限（3 営業日）はここから数える。依頼でなければ null。 */
    orderSentAt: date("order_sent_at"),
    /**
     * 会社DB のタスクから自動で作ったオーダーの No.（仮想プロジェクトの会社DB のタスク。lib/sheets/link-plan.ts）。null = 人が作ったタスク。
     * 担当・件名・開始・期日は会社DB に合わせる。
     */
    sheetTaskNo: text("sheet_task_no"),
    /** 会社DB で担当が変わった・タスクが消えたため、会社DB から切り離した日（検収済み・中止で残したもの）。入っていれば追いかけない。 */
    sheetChangedAt: date("sheet_changed_at"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tasks_project_idx").on(t.projectId),
    index("tasks_receiver_idx").on(t.receiverShokuseiId),
    index("tasks_assignee_idx").on(t.assigneeMemberId),
    check("tasks_order_amount_nonneg", sql`${t.orderAmount} is null or ${t.orderAmount} >= 0`),
    check("tasks_estimated_nonneg", sql`${t.estimatedHours} is null or ${t.estimatedHours} >= 0`),
    check("tasks_return_note", sql`${t.returnedAt} is null or (${t.returnNote} is not null and length(trim(${t.returnNote})) > 0)`),
    check("tasks_received_or_returned", sql`${t.receivedAt} is null or ${t.returnedAt} is null`),
    check("tasks_accepted_received", sql`${t.acceptedAt} is null or ${t.receivedAt} is not null`),
    check("tasks_order_sent", sql`(${t.receiverShokuseiId} is null) = (${t.orderSentAt} is null)`),
    // 会社DB から来たオーダーは、追いかけている間（切り離していない）はプロジェクト × No. で 1 つだけ
    uniqueIndex("tasks_sheet_order_uq")
      .on(t.projectId, t.sheetTaskNo)
      .where(sql`${t.sheetTaskNo} is not null and ${t.sheetChangedAt} is null`),
  ],
);

/**
 * プロジェクトの提案（docs/spec.md §2・§3）。プロジェクトを作れないメンバーが、自分の職制に「こういう仕事を始めたい」と出す。
 * 職制長・上長が「始める」と、同じ中身でプロジェクトを作り（主と作った人は提案した人）、project_id を入れる。
 * 「見送る」は理由が要る。返事待ちのあいだは提案した人が直す・取り下げる。提案はプロジェクトではないので、一覧・PL・ガント・ログには出ない。
 */
export const projectProposals = pgTable(
  "project_proposals",
  {
    id: serial("id").primaryKey(),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    companyId: integer("company_id").references(() => companies.id),
    brandId: integer("brand_id").references(() => brands.id),
    name: text("name").notNull(),
    icon: text("icon"),
    kgi: text("kgi"),
    budgetHours: numeric("budget_hours", { precision: 7, scale: 1 }),
    /** なぜやるか。 */
    reason: text("reason").notNull(),
    proposedBy: integer("proposed_by")
      .notNull()
      .references(() => members.id),
    status: proposalStatusEnum("status").notNull().default("pending"),
    decidedBy: integer("decided_by").references(() => members.id),
    decidedAt: date("decided_at"),
    declineReason: text("decline_reason"),
    /** 始めたときに作ったプロジェクト。プロジェクトを消すと空になる（提案の記録は残す）。 */
    projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("project_proposals_shokusei_idx").on(t.shokuseiId),
    check("project_proposals_budget_hours_nonneg", sql`${t.budgetHours} is null or ${t.budgetHours} >= 0`),
    check(
      "project_proposals_declined_reason",
      sql`${t.status} <> 'declined' or (${t.declineReason} is not null and length(trim(${t.declineReason})) > 0)`,
    ),
    check("project_proposals_decided", sql`${t.status} in ('pending', 'withdrawn') or (${t.decidedBy} is not null and ${t.decidedAt} is not null)`),
  ],
);

export const meetings = pgTable("meetings", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").references(() => projects.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  heldAt: timestamp("held_at", { withTimezone: true }).notNull(),
  attendeeIds: jsonb("attendee_ids").$type<number[]>().notNull().default([]),
  body: jsonb("body"),
  createdBy: integer("created_by")
    .notNull()
    .references(() => members.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ─── ログ・支出・計画（段階 3） ───────────────────────────────────────

export const workLogs = pgTable(
  "work_logs",
  {
    id: serial("id").primaryKey(),
    /** 週の月曜日。 */
    weekStart: date("week_start").notNull(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id),
    /** どの職制として書いた時間か（兼務者は行ごとに選ぶ）。人件費はこの職制に、書いた人の時給で数える（lib/pl/wage.ts）。 */
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    companyId: integer("company_id").references(() => companies.id),
    projectId: integer("project_id").references(() => projects.id),
    taskId: integer("task_id").references(() => tasks.id),
    hours: numeric("hours", { precision: 6, scale: 1 }).notNull(),
    /** hours のうち残業の時間（0.5 刻み、hours 以下）。コストは時給 × 割増で数える。 */
    overtimeHours: numeric("overtime_hours", { precision: 6, scale: 1 }).notNull().default("0"),
    description: text("description").notNull(),
    deliverableUrl: text("deliverable_url"),
    /** 成果物リンクが無いときの理由（design.md §6：リンク必須、無いときは理由）。URL と同時には入らない。 */
    noDeliverableReason: text("no_deliverable_reason"),
    resultNote: text("result_note"),
    /** 仮想プロジェクト（会社DB とつないだプロジェクト）のログで選んだ会社DB のタスクの No.（任意）。project_id があるときだけ。 */
    sheetTaskNo: text("sheet_task_no"),
    approvedBy: integer("approved_by").references(() => members.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("work_logs_member_week_idx").on(t.memberId, t.weekStart),
    index("work_logs_shokusei_week_idx").on(t.shokuseiId, t.weekStart),
    check("work_logs_hours_step", sql`${t.hours} > 0 and mod(${t.hours} * 2, 1) = 0`),
    check(
      "work_logs_overtime_range",
      sql`${t.overtimeHours} >= 0 and ${t.overtimeHours} <= ${t.hours} and mod(${t.overtimeHours} * 2, 1) = 0`,
    ),
    check("work_logs_week_monday", sql`extract(isodow from ${t.weekStart}) = 1`),
    check("work_logs_deliverable_xor", sql`${t.deliverableUrl} is null or ${t.noDeliverableReason} is null`),
    check("work_logs_sheet_task_project", sql`${t.sheetTaskNo} is null or ${t.projectId} is not null`),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: serial("id").primaryKey(),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    companyId: integer("company_id").references(() => companies.id),
    projectId: integer("project_id").references(() => projects.id),
    periodId: integer("period_id")
      .notNull()
      .references(() => periods.id),
    kind: expenseKindEnum("kind").notNull(),
    amount: integer("amount").notNull(),
    spentOn: date("spent_on").notNull(),
    status: expenseStatusEnum("status").notNull(),
    note: text("note"),
  },
  (t) => [
    index("expenses_shokusei_period_idx").on(t.shokuseiId, t.periodId),
    check("expenses_amount_nonneg", sql`${t.amount} >= 0`),
  ],
);

/** 期初に確定した PL 計画（/admin の「計画を確定」）。data の形は lib/pl/pl.ts の PlPlanSnapshot。 */
export const planSnapshots = pgTable(
  "plan_snapshots",
  {
    id: serial("id").primaryKey(),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    periodId: integer("period_id")
      .notNull()
      .references(() => periods.id),
    data: jsonb("data").notNull(),
    createdBy: integer("created_by")
      .notNull()
      .references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [unique("plan_snapshots_shokusei_period_uq").on(t.shokuseiId, t.periodId)],
);

// ─── 表の並び ─────────────────────────────────────────────────────────

/**
 * 管理画面の表で選んだ並び（列と向き）。表ごとに 1 行、全員で共有。
 * 職制・会社・メンバーは、この並びで sort_order も振り直す（サイドバー・選択肢など表面の並びがそろう）。
 * 列名・表名の正本は lib/table-sort.ts の ADMIN_SORT_COLUMNS。
 */
export const tableSorts = pgTable(
  "table_sorts",
  {
    tableKey: text("table_key").primaryKey(),
    columnKey: text("column_key").notNull(),
    dir: text("dir").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("table_sorts_dir", sql`${t.dir} in ('asc', 'desc')`)],
);

// ─── タレント（人の基本情報・グレード・報酬・指標・上長メモ） ─────────────────
// 見せてよいかは lib/talent/access.ts（lib/authz の talent.* と AUTH_MODE）。報酬・上長メモは見られる人のときだけ読む。

/** グレードの履歴。最初の行が初期グレード、以降は昇格・降格（lib/talent/history.ts）。grade の値は lib/talent/grades.ts の GRADES。 */
export const gradeChanges = pgTable(
  "grade_changes",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    effectiveOn: date("effective_on").notNull(),
    grade: text("grade").notNull(),
    note: text("note"),
    createdBy: integer("created_by")
      .notNull()
      .references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [unique("grade_changes_member_effective_uq").on(t.memberId, t.effectiveOn)],
);

/** 雇用区分。employee＝社員、part_time＝アルバイト、dispatch＝派遣、contractor＝業務委託（社員でないものが社員以外。lib/pl/wage.ts の isNonEmployee）。 */
export const employmentCategoryEnum = pgEnum("employment_category", ["employee", "part_time", "dispatch", "contractor"]);
export type EmploymentCategory = (typeof employmentCategoryEnum.enumValues)[number];

/**
 * 雇用区分の履歴。その日の区分は effective_on ≤ その日で最も新しい行。行が無ければ社員。
 * 社員以外の週は、職制 PL で人件費に入れず社員以外の人件費（社外支出の staff）で持つ（lib/pl/wage.ts の isExpensedOn）。
 */
export const employmentChanges = pgTable(
  "employment_changes",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    effectiveOn: date("effective_on").notNull(),
    category: employmentCategoryEnum("category").notNull(),
    note: text("note"),
    createdBy: integer("created_by")
      .notNull()
      .references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [unique("employment_changes_member_effective_uq").on(t.memberId, t.effectiveOn)],
);

/** 社員以外（アルバイト・派遣・業務委託）の人の費用の数え方。hourly = 時給 × 承認済みのログの時間、monthly = 月額。 */
export const staffPayBasisEnum = pgEnum("staff_pay_basis", ["hourly", "monthly"]);
export type StaffPayBasis = (typeof staffPayBasisEnum.enumValues)[number];

/**
 * 社員以外（アルバイト・派遣・業務委託）の人の単価の履歴（適用日ごと）。その人の主な職制の PL の「社員以外の人件費」に自動で入る
 * （lib/pl/staff-pay.ts）。amount = 0 の行はそこでやめる。雇用区分が社員の週・月には使わない。
 */
export const staffPays = pgTable(
  "staff_pays",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    effectiveOn: date("effective_on").notNull(),
    basis: staffPayBasisEnum("basis").notNull(),
    /** 円。時給か月額（basis による）。 */
    amount: integer("amount").notNull(),
    note: text("note"),
    createdBy: integer("created_by")
      .notNull()
      .references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [unique("staff_pays_member_effective_uq").on(t.memberId, t.effectiveOn), check("staff_pays_amount_nonneg", sql`${t.amount} >= 0`)],
);

/** 報酬（月収・年収、円）の履歴。 */
export const compensationRecords = pgTable(
  "compensation_records",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    effectiveOn: date("effective_on").notNull(),
    monthlySalary: integer("monthly_salary").notNull(),
    annualSalary: integer("annual_salary").notNull(),
    /** 前回のボーナス（円）。条件によってもらっていない人は null（画面は「-」）。 */
    lastBonus: integer("last_bonus"),
    note: text("note"),
    createdBy: integer("created_by")
      .notNull()
      .references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique("compensation_records_member_effective_uq").on(t.memberId, t.effectiveOn),
    check("compensation_records_nonneg", sql`${t.monthlySalary} >= 0 and ${t.annualSalary} >= 0 and (${t.lastBonus} is null or ${t.lastBonus} >= 0)`),
  ],
);

/**
 * 人ごとの手当（月額・円）。確定拠出（会社負担）・家賃補助・交通費。適用日から次の行の前日まで効く。
 * 人件費に入る（家賃補助・交通費には法定福利費を掛け、確定拠出には掛けない。lib/pl/wage.ts・payroll.ts）。
 */
export const memberAllowances = pgTable(
  "member_allowances",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    effectiveOn: date("effective_on").notNull(),
    dcMonthly: integer("dc_monthly").notNull().default(0),
    housingMonthly: integer("housing_monthly").notNull().default(0),
    commuteMonthly: integer("commute_monthly").notNull().default(0),
    createdBy: integer("created_by").references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique("member_allowances_member_effective_uq").on(t.memberId, t.effectiveOn),
    check("member_allowances_nonneg", sql`${t.dcMonthly} >= 0 and ${t.housingMonthly} >= 0 and ${t.commuteMonthly} >= 0`),
  ],
);

/**
 * 1 人あたりの費用（全員に掛かるツールなどの月額・円）。名前ごとに、その日に効いている最新の行の額。やめるときは 0 の行を足す。
 * 人件費に入り、ログの時間に応じて職制に付く（法定福利費は掛けない）。
 */
export const perHeadCosts = pgTable(
  "per_head_costs",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    effectiveOn: date("effective_on").notNull(),
    monthlyAmount: integer("monthly_amount").notNull(),
  },
  (t) => [
    unique("per_head_costs_name_effective_uq").on(t.name, t.effectiveOn),
    check("per_head_costs_nonneg", sql`${t.monthlyAmount} >= 0`),
  ],
);

/**
 * 人ごとのツール（ChatGPT・ConoHa など、その人だけが使うものの月額）。個人インフラの一部。
 * 名前ごとに、その日に効いている最新の行の額（やめるときは 0 の行を足す）。人件費に入り、法定福利費は掛けない。
 */
export const memberTools = pgTable(
  "member_tools",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    effectiveOn: date("effective_on").notNull(),
    monthlyAmount: integer("monthly_amount").notNull(),
    createdBy: integer("created_by").references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique("member_tools_member_name_effective_uq").on(t.memberId, t.name, t.effectiveOn),
    check("member_tools_nonneg", sql`${t.monthlyAmount} >= 0`),
  ],
);

/**
 * 職制インフラ（チームで共有するもの：チームプラン・サーバ・共有アカウントなど）の月額。
 * 名前ごとに、その月の月末時点で効いている最新の行の額（やめるときは 0 の行）。その職制の社外支出に毎月入る（lib/pl/shokusei-tools.ts）。
 * 人件費にも予算の元にも入れない。その人のアカウント（席）に付くものは member_tools。
 */
export const shokuseiTools = pgTable(
  "shokusei_tools",
  {
    id: serial("id").primaryKey(),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id),
    name: text("name").notNull(),
    effectiveOn: date("effective_on").notNull(),
    monthlyAmount: integer("monthly_amount").notNull(),
    createdBy: integer("created_by").references(() => members.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique("shokusei_tools_shokusei_name_effective_uq").on(t.shokuseiId, t.name, t.effectiveOn),
    check("shokusei_tools_nonneg", sql`${t.monthlyAmount} >= 0`),
  ],
);

/** タレント指標の定義（360度評価・出席率・遅刻回数など）。1 行足せば画面と CSV に出る。 */
export const talentMetrics = pgTable(
  "talent_metrics",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull().unique(),
    label: text("label").notNull(),
    unit: talentUnitEnum("unit").notNull(),
    granularity: talentGranularityEnum("granularity").notNull(),
    visibility: talentVisibilityEnum("visibility").notNull().default("line"),
    /** 人のページで今期と前期を並べて比べる（遅刻・残業など）。false は今期だけを出し、過去は畳んでおく。 */
    comparePrevious: boolean("compare_previous").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: archivedAt(),
  },
  (t) => [check("talent_metrics_key_format", sql`${t.key} ~ '^[a-z][a-z0-9_]*$'`)],
);

/** 指標の値。period_key は month なら 'YYYY-MM'、half なら 'YYYYH1'（4〜9 月）/ 'YYYYH2'（10〜3 月）、year なら 'YYYY'。 */
export const talentMetricValues = pgTable(
  "talent_metric_values",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    metricId: integer("metric_id")
      .notNull()
      .references(() => talentMetrics.id, { onDelete: "cascade" }),
    periodKey: text("period_key").notNull(),
    value: numeric("value", { precision: 10, scale: 2 }).notNull(),
    /** 単位 ratio の分母（有休の付与日数など）。null はまだ決まっていない。ratio 以外は常に null。 */
    total: numeric("total", { precision: 10, scale: 2 }),
    note: text("note"),
    enteredBy: integer("entered_by")
      .notNull()
      .references(() => members.id),
    updatedAt: updatedAt(),
  },
  (t) => [unique("talent_metric_values_member_metric_period_uq").on(t.memberId, t.metricId, t.periodKey)],
);

/** 上長メモ（上長ラインが書く事実の記録）。本人には見せない（lib/authz の talent.viewLeadNotes）。 */
export const leadNotes = pgTable(
  "lead_notes",
  {
    id: serial("id").primaryKey(),
    /** 誰についてのメモか。 */
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    authorId: integer("author_id")
      .notNull()
      .references(() => members.id),
    occurredOn: date("occurred_on").notNull(),
    scene: text("scene").notNull(),
    fact: text("fact").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("lead_notes_member_idx").on(t.memberId, t.occurredOn)],
);

// ─── 360度評価（三人組） ──────────────────────────────────────────────
// r360_groups / r360_group_members（管理者が組む三人組。期をまたいで使い、いつでも組み替えられる）
// r360_cycles（期）→ r360_cycle_people（その期に割り当てのある人）→ r360_assignments（誰が誰を評価するか）→ r360_answers（自由記述は持たない。全社向けの 360 で書く）
// 割り当ての決め方は lib/r360/plan.ts、読み書きは lib/r360/data.ts、権限は lib/authz の r360.*。

export const r360CycleStatusEnum = pgEnum("r360_cycle_status", ["draft", "open", "closed"]);
export const r360AssignmentKindEnum = pgEnum("r360_assignment_kind", ["self", "peer"]);
export type R360CycleStatus = (typeof r360CycleStatusEnum.enumValues)[number];
export type R360AssignmentKind = (typeof r360AssignmentKindEnum.enumValues)[number];

/** 360度評価の期。draft で作り、open で組（r360_groups）から割り当てを作り、closed で締めて review_360 に書く。open は同時に 1 つだけ。 */
export const r360Cycles = pgTable(
  "r360_cycles",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    /** talent_metric_values.period_key（half）と同じ形：'YYYYH1'（4〜9 月）/ 'YYYYH2'（10〜3 月）。締めたときの review_360 の期間。 */
    periodKey: text("period_key").notNull(),
    status: r360CycleStatusEnum("status").notNull().default("draft"),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check("r360_cycles_period_key_format", sql`${t.periodKey} ~ '^[0-9]{4}H[12]$'`),
    check("r360_cycles_name_not_blank", sql`length(trim(${t.name})) > 0`),
    uniqueIndex("r360_cycles_one_open_uq").on(t.status).where(sql`${t.status} = 'open'`),
  ],
);

/**
 * 三人組（360度評価の組）。管理者が 管理 → 360度評価 で組む（基本 3 人、2〜4 人まで）。上長ライン（lead_member_id）とは別で、
 * 誰と評価し合うかだけを決める。結果を見られる範囲は上長ラインのまま（lib/authz の r360.viewResult）。
 * 期をまたいで使い、回答中の期があるときに組み替えると、その期の割り当てにもすぐ効く（lib/r360/groups.ts）。
 */
export const r360Groups = pgTable("r360_groups", {
  id: serial("id").primaryKey(),
  createdAt: createdAt(),
});

/** 組の顔ぶれ。1 人が入れる組は 1 つだけ（member_id が主キー）。 */
export const r360GroupMembers = pgTable(
  "r360_group_members",
  {
    memberId: integer("member_id")
      .primaryKey()
      .references(() => members.id, { onDelete: "cascade" }),
    groupId: integer("group_id")
      .notNull()
      .references(() => r360Groups.id, { onDelete: "cascade" }),
  },
  (t) => [index("r360_group_members_group_idx").on(t.groupId)],
);

/** その期に割り当てのある人（割り当ての外部キーの相手）。期を開いたときと、回答中に組を組み替えたときに足す。 */
export const r360CyclePeople = pgTable(
  "r360_cycle_people",
  {
    cycleId: integer("cycle_id")
      .notNull()
      .references(() => r360Cycles.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id),
  },
  (t) => [primaryKey({ columns: [t.cycleId, t.memberId] })],
);

/** 誰（rater）が誰（ratee）を評価するか。self は本人、peer は同じ組の相手。提出後は回答を変えられない。 */
export const r360Assignments = pgTable(
  "r360_assignments",
  {
    id: serial("id").primaryKey(),
    cycleId: integer("cycle_id").notNull(),
    raterId: integer("rater_id")
      .notNull()
      .references(() => members.id),
    rateeId: integer("ratee_id")
      .notNull()
      .references(() => members.id),
    kind: r360AssignmentKindEnum("kind").notNull(),
    /** 提出した時刻。null = 未提出。 */
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("r360_assignments_cycle_rater_ratee_uq").on(t.cycleId, t.raterId, t.rateeId),
    check("r360_assignments_kind_matches", sql`(${t.kind} = 'self') = (${t.raterId} = ${t.rateeId})`),
    foreignKey({
      name: "r360_assignments_rater_fk",
      columns: [t.cycleId, t.raterId],
      foreignColumns: [r360CyclePeople.cycleId, r360CyclePeople.memberId],
    }).onDelete("cascade"),
    foreignKey({
      name: "r360_assignments_ratee_fk",
      columns: [t.cycleId, t.rateeId],
      foreignColumns: [r360CyclePeople.cycleId, r360CyclePeople.memberId],
    }).onDelete("cascade"),
  ],
);

/** 1 問ごとの回答。はい = 1 / いいえ = 0 だけ（check）。 */
export const r360Answers = pgTable(
  "r360_answers",
  {
    id: serial("id").primaryKey(),
    assignmentId: integer("assignment_id")
      .notNull()
      .references(() => r360Assignments.id, { onDelete: "cascade" }),
    questionNo: smallint("question_no").notNull(),
    value: smallint("value").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("r360_answers_assignment_question_uq").on(t.assignmentId, t.questionNo),
    check("r360_answers_question_no_range", sql`${t.questionNo} between 1 and 111`),
    check("r360_answers_value_01", sql`${t.value} in (0, 1)`),
  ],
);

// ─── 目標シート ──────────────────────────────────────────────────────
// 1 人 1 期 1 行。中身（個人目標・グレード表の目安・昇格評価・ボーナス査定）は jsonb で持ち、形は lib/goals/sheet.ts の normalizeGoalSheet が決める。
// 誰がどの項目を書けるかは lib/authz の goal.*、読み書きは lib/goals/data.ts。

/** 目標シート。period_code は periods.code（'2026H2'）。data は保存のたびに normalizeGoalSheet を通した形だけを入れる。 */
export const goalSheets = pgTable(
  "goal_sheets",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    periodCode: text("period_code")
      .notNull()
      .references(() => periods.code, { onUpdate: "cascade" }),
    data: jsonb("data").notNull(),
    /** 最後に保存した人（本人・上長ライン・管理者）。 */
    updatedBy: integer("updated_by")
      .notNull()
      .references(() => members.id),
    updatedAt: updatedAt(),
  },
  (t) => [unique("goal_sheets_member_period_uq").on(t.memberId, t.periodCode)],
);

/**
 * 目標シートの期の締め（1 期 1 行。行があれば締めた期）。締めた期のシートは誰も書けない（代表・本人も）。
 * 締める・外すのは管理者として見ている管理者（lib/authz の goal.closePeriod）。外すと行を消す。
 */
export const goalPeriodClosures = pgTable("goal_period_closures", {
  periodCode: text("period_code")
    .primaryKey()
    .references(() => periods.code, { onUpdate: "cascade" }),
  closedBy: integer("closed_by")
    .notNull()
    .references(() => members.id),
  closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── 入退社（/onoff。docs/onoff.md） ──────────────────────────────────
// 元は別アプリ ig-onoff の Prisma モデル。列・既定値・索引・一意・外部キーの消し方を 1 対 1 で移している。
// ig-onoff の Member は職制ハブの members を使う（担当者・完了した人・履歴の操作者など）。
// 社員台帳（hr_people）は members とは別の台帳（アルバイト・業務委託・退職者も入る）。member_id で任意にひも付く。

export const hrPersonStatusEnum = pgEnum("hr_person_status", ["ACTIVE", "LEFT"]);
export const hrAccountStatusEnum = pgEnum("hr_account_status", ["ACTIVE", "STOPPED", "DELETED"]);
export const hrServiceActionEnum = pgEnum("hr_service_action", ["CREATE", "DELETE"]);
export const hrCaseKindEnum = pgEnum("hr_case_kind", ["JOIN", "LEAVE"]);
export const hrCaseStatusEnum = pgEnum("hr_case_status", ["ACTIVE", "DONE", "CANCELED"]);
/** 期日の起点。NONE = 期日なし、JOIN_DATE = 入社日、LAST_DAY = 最終出勤日、LEAVE_DATE = 退職日。 */
export const hrAnchorEnum = pgEnum("hr_anchor", ["NONE", "JOIN_DATE", "LAST_DAY", "LEAVE_DATE"]);
/** 手順の状態。NA = 対象外。 */
export const hrTaskStatusEnum = pgEnum("hr_task_status", ["TODO", "DONE", "NA"]);
/** 現場フォームの受付。REQUESTED = 依頼済み・入力待ち、NEW = 未処理、IMPORTED = 取り込み済み、DISMISSED = 取り込まない。 */
export const hrIntakeStatusEnum = pgEnum("hr_intake_status", ["REQUESTED", "NEW", "IMPORTED", "DISMISSED"]);

export type HrPersonStatus = (typeof hrPersonStatusEnum.enumValues)[number];
export type HrAccountStatus = (typeof hrAccountStatusEnum.enumValues)[number];
export type HrServiceAction = (typeof hrServiceActionEnum.enumValues)[number];
export type HrCaseKind = (typeof hrCaseKindEnum.enumValues)[number];
export type HrCaseStatus = (typeof hrCaseStatusEnum.enumValues)[number];
export type HrAnchor = (typeof hrAnchorEnum.enumValues)[number];
export type HrTaskStatus = (typeof hrTaskStatusEnum.enumValues)[number];
export type HrIntakeStatus = (typeof hrIntakeStatusEnum.enumValues)[number];

/** 入退社の表の日付（Prisma の @db.Date と同じく、UTC 0 時の Date で読み書きする）。 */
const hrDate = (name: string) => date(name, { mode: "date" });
const hrCreatedAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
/** Prisma の @updatedAt。更新のたびに今の時刻を入れる。 */
const hrUpdatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** 担当区分（人事 / 労務 / 総務 / 情シス / 制作）。 */
export const hrTeams = pgTable("hr_teams", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** 担当者未定のタスクを作るときの既定担当者。 */
  defaultAssigneeId: integer("default_assignee_id").references(() => members.id, { onDelete: "set null" }),
});

/** 担当区分に入っているメンバー。 */
export const hrTeamMembers = pgTable(
  "hr_team_members",
  {
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    teamId: integer("team_id")
      .notNull()
      .references(() => hrTeams.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.teamId] })],
);

/** 社員（アルバイト・派遣・業務委託・退職者も含む）。入社の案件で自動で増え、画面から手で足すこともできる。 */
export const hrPeople = pgTable(
  "hr_people",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    nameKana: text("name_kana"),
    /** 主なアドレス。 */
    email: text("email"),
    /** 照合用のアドレス（主なアドレス以外も。小文字）。 */
    emails: text("emails").array().notNull().default(sql`'{}'::text[]`),
    company: text("company"),
    department: text("department"),
    employment: text("employment"),
    /** SmartHR の社員番号など。 */
    employeeNo: text("employee_no"),
    status: hrPersonStatusEnum("status").notNull().default("ACTIVE"),
    joinDate: hrDate("join_date"),
    leaveDate: hrDate("leave_date"),
    note: text("note"),
    /** 職制ハブのメンバー（任意・1 人に 1 つ）。 */
    memberId: integer("member_id")
      .unique()
      .references(() => members.id, { onDelete: "set null" }),
    createdAt: hrCreatedAt(),
    updatedAt: hrUpdatedAt(),
  },
  (t) => [index("hr_people_status_idx").on(t.status)],
);

/** 契約しているサービス（Google Workspace・Notion・1Password など）。 */
export const hrServices = pgTable("hr_services", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  teamId: integer("team_id")
    .notNull()
    .references(() => hrTeams.id, { onDelete: "restrict" }),
  adminUrl: text("admin_url"),
  /** 契約数（分かれば）。 */
  seatLimit: integer("seat_limit"),
  /** サービス固有の項目。[{ key, label, type: "text" | "select" | "multi", options? }]（lib/onoff/accounts.ts の FieldDef）。 */
  fields: jsonb("fields").notNull().default(sql`'[]'::jsonb`),
  /** 入社時に作るかの条件。空 = すべて。 */
  employments: text("employments").array().notNull().default(sql`'{}'::text[]`),
  companies: text("companies").array().notNull().default(sql`'{}'::text[]`),
  /** 入社・退職の手順を自動で作るか。 */
  autoTasks: boolean("auto_tasks").notNull().default(true),
  renewalDate: hrDate("renewal_date"),
  /** 月払い / 年払い。 */
  billing: text("billing"),
  /** 1 アカウントあたりの月額（円）。 */
  unitPrice: integer("unit_price"),
  /** 人数によらない月額（円）。 */
  fixedPrice: integer("fixed_price"),
  /** 棚卸し（管理画面の利用者一覧と台帳を突き合わせた日）。 */
  checkedAt: hrDate("checked_at"),
  checkedBy: text("checked_by"),
  note: text("note"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  /** 入社のときに最初から選ぶ（誰でも。会社・雇用区分の条件は効く）。「作るアカウント」の対象にはしない（lib/onoff/infra-accounts.ts）。 */
  defaultOnJoin: boolean("default_on_join").notNull().default(false),
  createdAt: hrCreatedAt(),
  updatedAt: hrUpdatedAt(),
});

/**
 * サービス ↔ 職制ハブのインフラの名前（1 人あたりの費用・個人のツール・職制インフラの name。どれも自由入力で、名前の空間は 1 つ）。
 * 1 つの名前は 1 つのサービスにだけ付く（同じ名前は種類が違っても同じツールとみなす）。入社の既定と「作るアカウント」に使う。
 * 逆向き（アカウントを作ってもインフラの費用は変えない）はしない。
 */
export const hrServiceInfra = pgTable(
  "hr_service_infra",
  {
    infraName: text("infra_name").primaryKey(),
    serviceId: integer("service_id")
      .notNull()
      .references(() => hrServices.id, { onDelete: "cascade" }),
  },
  (t) => [
    index("hr_service_infra_service_idx").on(t.serviceId),
    check("hr_service_infra_name_trimmed", sql`${t.infraName} <> '' and ${t.infraName} = btrim(${t.infraName})`),
  ],
);

/** 主な職制がこの職制の人は、入社のときに最初から選ぶ（Dialpad を会社ごとに分けるなど）。「作るアカウント」の対象にはしない。 */
export const hrServiceShokusei = pgTable(
  "hr_service_shokusei",
  {
    serviceId: integer("service_id")
      .notNull()
      .references(() => hrServices.id, { onDelete: "cascade" }),
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.shokuseiId] }), index("hr_service_shokusei_shokusei_idx").on(t.shokuseiId)],
);

/** アカウント（社員に紐づかない共有アカウントもあるので表示名を持つ）。 */
export const hrAccounts = pgTable(
  "hr_accounts",
  {
    id: serial("id").primaryKey(),
    serviceId: integer("service_id")
      .notNull()
      .references(() => hrServices.id, { onDelete: "cascade" }),
    personId: integer("person_id").references(() => hrPeople.id, { onDelete: "set null" }),
    displayName: text("display_name").notNull(),
    /** メールアドレスやユーザー ID。 */
    loginId: text("login_id"),
    status: hrAccountStatusEnum("status").notNull().default("ACTIVE"),
    startedAt: hrDate("started_at"),
    endedAt: hrDate("ended_at"),
    attrs: jsonb("attrs").notNull().default(sql`'{}'::jsonb`),
    note: text("note"),
    /** 入社手順の完了で作られた場合（hr_case_tasks.id。外部キーは持たない）。 */
    createdByTaskId: integer("created_by_task_id"),
    /** 退職手順の完了で削除済みにした場合。 */
    deletedByTaskId: integer("deleted_by_task_id"),
    createdAt: hrCreatedAt(),
    updatedAt: hrUpdatedAt(),
  },
  (t) => [
    index("hr_accounts_service_status_idx").on(t.serviceId, t.status),
    index("hr_accounts_person_idx").on(t.personId),
  ],
);

/** 入社 / 退職 1 件。作成時にひな形（hr_task_templates）から手順（hr_case_tasks）を縦に展開する。 */
export const hrCases = pgTable(
  "hr_cases",
  {
    id: serial("id").primaryKey(),
    kind: hrCaseKindEnum("kind").notNull(),
    personId: integer("person_id").references(() => hrPeople.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    nameKana: text("name_kana"),
    nameRoman: text("name_roman"),
    company: text("company").notNull(),
    /** 担当・部署（例: CRM）。 */
    department: text("department"),
    /** 雇用区分（lib/onoff/options.ts の EMPLOYMENTS）。 */
    employment: text("employment").notNull(),
    /** マグネット等のカラー。 */
    color: text("color"),
    joinDate: hrDate("join_date"),
    lastWorkDate: hrDate("last_work_date"),
    leaveDate: hrDate("leave_date"),
    status: hrCaseStatusEnum("status").notNull().default("ACTIVE"),
    note: text("note"),
    /** 未使用（旧・人ごとのリンク）。 */
    intakeToken: text("intake_token"),
    intakeSubmittedAt: timestamp("intake_submitted_at", { withTimezone: true }),
    /** 入力した人の名前。 */
    intakeBy: text("intake_by"),
    /** 現場からの連絡事項。 */
    intakeNote: text("intake_note"),
    /** 会社アドレス（名刺に載せるもの。複数なら改行区切り）。 */
    email: text("email"),
    /** Dialpad 個人番号。 */
    dialpad: text("dialpad"),
    /** PC 管理番号。 */
    pcAssetNo: text("pc_asset_no"),
    /** Jinjer 登録項目（入社のみ）。 */
    jinjer: jsonb("jinjer"),
    /**
     * 入社する人の職制（入社のみ・任意）。作るアカウントの既定（主な職制で選ぶサービス）と、手順「職制ハブに登録する」の主な職制の初期値に使う。
     * 職制ハブにいる人の案件では入れない（メンバーの主な職制を使う）。
     */
    shokuseiId: integer("shokusei_id").references(() => shokusei.id, { onDelete: "set null" }),
    createdById: integer("created_by_id").references(() => members.id, { onDelete: "set null" }),
    createdAt: hrCreatedAt(),
    updatedAt: hrUpdatedAt(),
  },
  (t) => [
    index("hr_cases_status_kind_idx").on(t.status, t.kind),
    index("hr_cases_intake_token_idx").on(t.intakeToken),
  ],
);

/** 手順のひな形。 */
export const hrTaskTemplates = pgTable(
  "hr_task_templates",
  {
    id: serial("id").primaryKey(),
    kind: hrCaseKindEnum("kind").notNull(),
    teamId: integer("team_id")
      .notNull()
      .references(() => hrTeams.id, { onDelete: "restrict" }),
    /** 表示用のタイミング（例: 1.5か月前）。並びは offset で決まる。 */
    timing: text("timing").notNull(),
    /** 大項目（例: アカウント作成）。 */
    category: text("category"),
    title: text("title").notNull(),
    doneCondition: text("done_condition"),
    anchor: hrAnchorEnum("anchor").notNull(),
    offsetDays: integer("offset_days").notNull().default(0),
    /** true なら土日（と祝日）を除いて数える。 */
    businessDays: boolean("business_days").notNull().default(false),
    /** 対象条件。空 = すべて。 */
    employments: text("employments").array().notNull().default(sql`'{}'::text[]`),
    companies: text("companies").array().notNull().default(sql`'{}'::text[]`),
    /** email / dialpad / pcAssetNo — タスク上で案件の値を入力させる。 */
    inputKey: text("input_key"),
    /** サービスに紐づく手順（完了するとアカウント台帳が増減する）。 */
    serviceId: integer("service_id").references(() => hrServices.id, { onDelete: "set null" }),
    serviceAction: hrServiceActionEnum("service_action"),
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: hrCreatedAt(),
    updatedAt: hrUpdatedAt(),
  },
  (t) => [index("hr_task_templates_kind_active_idx").on(t.kind, t.active)],
);

/** 案件ごとの手順。ひな形の内容を作成時点でコピーして持つ（ひな形を直しても進行中の案件は変わらない）。 */
export const hrCaseTasks = pgTable(
  "hr_case_tasks",
  {
    id: serial("id").primaryKey(),
    caseId: integer("case_id")
      .notNull()
      .references(() => hrCases.id, { onDelete: "cascade" }),
    templateId: integer("template_id").references(() => hrTaskTemplates.id, { onDelete: "set null" }),
    teamId: integer("team_id")
      .notNull()
      .references(() => hrTeams.id, { onDelete: "restrict" }),
    timing: text("timing").notNull(),
    category: text("category"),
    title: text("title").notNull(),
    doneCondition: text("done_condition"),
    anchor: hrAnchorEnum("anchor").notNull(),
    offsetDays: integer("offset_days").notNull().default(0),
    businessDays: boolean("business_days").notNull().default(false),
    inputKey: text("input_key"),
    serviceId: integer("service_id").references(() => hrServices.id, { onDelete: "set null" }),
    serviceAction: hrServiceActionEnum("service_action"),
    sortOrder: integer("sort_order").notNull().default(0),
    dueDate: hrDate("due_date"),
    /** 手で期日を変えたら true（基準日を変えても再計算しない）。 */
    dueOverridden: boolean("due_overridden").notNull().default(false),
    assigneeId: integer("assignee_id").references(() => members.id, { onDelete: "set null" }),
    status: hrTaskStatusEnum("status").notNull().default("TODO"),
    note: text("note"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneById: integer("done_by_id").references(() => members.id, { onDelete: "set null" }),
    createdAt: hrCreatedAt(),
    updatedAt: hrUpdatedAt(),
  },
  (t) => [
    index("hr_case_tasks_case_idx").on(t.caseId),
    index("hr_case_tasks_assignee_status_idx").on(t.assigneeId, t.status),
    index("hr_case_tasks_team_status_idx").on(t.teamId, t.status),
    index("hr_case_tasks_status_due_idx").on(t.status, t.dueDate),
  ],
);

/** 部署ごとなどの「入社時に作るアカウント」の標準セット。 */
export const hrAccountSets = pgTable("hr_account_sets", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  serviceIds: integer("service_ids").array().notNull().default(sql`'{}'::integer[]`),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: hrCreatedAt(),
});

/** 変更履歴（アカウント・サービス・社員・貸与物・手順のチェック・現場フォーム）。操作者が消えても残るよう名前も持つ。 */
export const hrAuditLogs = pgTable(
  "hr_audit_logs",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorId: integer("actor_id").references(() => members.id, { onDelete: "set null" }),
    actorName: text("actor_name").notNull(),
    /** account / service / person / asset / task / case / intake。 */
    entity: text("entity").notNull(),
    entityId: integer("entity_id"),
    /** 社員ページで絞るため。 */
    personId: integer("person_id"),
    /** サービスページで絞るため。 */
    serviceId: integer("service_id"),
    /** 作成 / 変更 / 削除済みに / 完了 など。 */
    action: text("action").notNull(),
    summary: text("summary").notNull(),
  },
  (t) => [
    index("hr_audit_logs_at_idx").on(t.at),
    index("hr_audit_logs_person_idx").on(t.personId),
    index("hr_audit_logs_service_idx").on(t.serviceId),
  ],
);

/** 現場に配る入社情報フォームのリンク（全員共通・空欄で配る。部署ごとに分けてもよい）。 */
export const hrIntakeLinks = pgTable("hr_intake_links", {
  id: serial("id").primaryKey(),
  token: text("token").notNull().unique(),
  /** 例: 全社用、メビウス用。 */
  label: text("label").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: hrCreatedAt(),
});

/** 現場が送ってきた入社情報（1 送信 = 1 人）。確認して入社の案件に取り込む。 */
export const hrIntakeSubmissions = pgTable(
  "hr_intake_submissions",
  {
    id: serial("id").primaryKey(),
    /** 共通リンクから送られたとき。 */
    linkId: integer("link_id").references(() => hrIntakeLinks.id, { onDelete: "cascade" }),
    /** 依頼したときの専用リンク。 */
    requestToken: text("request_token"),
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    requestedBy: text("requested_by"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    submitterName: text("submitter_name").notNull(),
    name: text("name").notNull(),
    joinDate: hrDate("join_date"),
    /** フォームの内容。 */
    data: jsonb("data").notNull(),
    status: hrIntakeStatusEnum("status").notNull().default("NEW"),
    caseId: integer("case_id").references(() => hrCases.id, { onDelete: "set null" }),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    handledById: integer("handled_by_id").references(() => members.id, { onDelete: "set null" }),
  },
  (t) => [
    index("hr_intake_submissions_status_submitted_idx").on(t.status, t.submittedAt),
    index("hr_intake_submissions_request_token_idx").on(t.requestToken),
  ],
);

/**
 * 貸与物（PC・携帯・周辺機器・モニター・OA 機器）。種別・状態の選択肢は lib/onoff/assets.ts。
 * attrs はシートごとの列（F-Secure / IP / 購入日 など）。{ 項目名: 値 }
 */
export const hrAssets = pgTable(
  "hr_assets",
  {
    id: serial("id").primaryKey(),
    category: text("category").notNull(),
    /** 管理番号（空のものもある）。 */
    assetNo: text("asset_no"),
    status: text("status").notNull(),
    /** デバイス名。 */
    name: text("name"),
    /** 容量など。 */
    spec: text("spec"),
    personId: integer("person_id").references(() => hrPeople.id, { onDelete: "set null" }),
    /** 社員以外の利用者（会議室・店舗・税理士用 など）。 */
    holder: text("holder"),
    /** 利用部門・設置場所。 */
    place: text("place"),
    phone: text("phone"),
    attrs: jsonb("attrs").notNull().default(sql`'{}'::jsonb`),
    note: text("note"),
    createdAt: hrCreatedAt(),
    updatedAt: hrUpdatedAt(),
  },
  (t) => [
    index("hr_assets_person_idx").on(t.personId),
    index("hr_assets_category_status_idx").on(t.category, t.status),
    index("hr_assets_asset_no_idx").on(t.assetNo),
  ],
);

export type HrPerson = typeof hrPeople.$inferSelect;
export type HrService = typeof hrServices.$inferSelect;
export type HrAccount = typeof hrAccounts.$inferSelect;
export type HrAsset = typeof hrAssets.$inferSelect;
export type HrTeam = typeof hrTeams.$inferSelect;
export type HrAuditLog = typeof hrAuditLogs.$inferSelect;
export type HrCase = typeof hrCases.$inferSelect;
export type HrTaskTemplate = typeof hrTaskTemplates.$inferSelect;
export type HrCaseTask = typeof hrCaseTasks.$inferSelect;
export type HrIntakeLink = typeof hrIntakeLinks.$inferSelect;
export type HrIntakeSubmission = typeof hrIntakeSubmissions.$inferSelect;

// ─── 会社DB（会社のタスク表スプレッドシートの写し。読み取り専用。spec「会社DB」・lib/sheets/） ──────────
// 職制のプロジェクト・タスク・PL とはつながない別の表（毎朝の通知には担当の分だけ別の節で載せる。lib/notify/providers/company-tasks.ts）。毎朝の読み込みで会社ごとに全件入れ替える（手で直さない）。

/** 会社ごとの最後の読み込み（1 社 1 行）。失敗したときは写しを残したまま ok = false と error を書く。 */
export const companySheetSyncs = pgTable("company_sheet_syncs", {
  id: serial("id").primaryKey(),
  companyId: integer("company_id")
    .notNull()
    .unique()
    .references(() => companies.id, { onDelete: "cascade" }),
  /** 最後に読みにいった日時（成功・失敗とも）。 */
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull(),
  ok: boolean("ok").notNull(),
  error: text("error"),
  /** 最後に写しを入れ替えられた日時。今の写しはこの時点のスプレッドシート。 */
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  /** 件数・名前の未一致・警告（lib/sheets/sync.ts の SyncCounts）。 */
  counts: jsonb("counts").notNull().default(sql`'{}'::jsonb`),
  /** 職制DB への反映（仮想プロジェクトとオーダーの追いかけ。lib/sheets/link-apply.ts）を最後に試した日時。 */
  linkSyncedAt: timestamp("link_synced_at", { withTimezone: true }),
  /** applied = 反映した / held = 大きく変わったので止めた / failed = 失敗した（写しの入れ替えは成功のまま）。 */
  linkStatus: text("link_status"),
  /** その回に外す・アーカイブ・削除・中止になる件数（止めたときは止めた件数）。 */
  linkAffected: integer("link_affected"),
  /** その回の時点でつながっていた件数（仮想プロジェクト ＋ 会社DB から来たオーダー）。 */
  linkLinked: integer("link_linked"),
  linkError: text("link_error"),
}, (t) => [check("company_sheet_syncs_link_status", sql`${t.linkStatus} is null or ${t.linkStatus} in ('applied', 'held', 'failed')`)]);

/** スプレッドシート「プロジェクト一覧」の行。 */
export const sheetProjects = pgTable(
  "sheet_projects",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    pjId: text("pj_id").notNull(),
    /** 大分類（部署）。 */
    division: text("division"),
    name: text("name").notNull(),
    goal: text("goal"),
    /** 責任者（シートの文字そのまま）と、一致したメンバー。 */
    ownerName: text("owner_name"),
    ownerMemberId: integer("owner_member_id").references(() => members.id, { onDelete: "set null" }),
    /** 職制（シートの文字そのまま）と、一致した職制。 */
    shokuseiLabel: text("shokusei_label"),
    shokuseiId: integer("shokusei_id").references(() => shokusei.id, { onDelete: "set null" }),
    status: text("status"),
    sortOrder: integer("sort_order").notNull(),
  },
  (t) => [unique("sheet_projects_company_pj_uq").on(t.companyId, t.pjId)],
);

/** スプレッドシート「タスク一覧」と「完了・停止」の行。 */
export const sheetTasks = pgTable(
  "sheet_tasks",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    /** No.（T001 / D001）。 */
    taskNo: text("task_no").notNull(),
    pjId: text("pj_id"),
    sheetProjectId: integer("sheet_project_id").references(() => sheetProjects.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    doneCriteria: text("done_criteria"),
    assigneeName: text("assignee_name"),
    assigneeMemberId: integer("assignee_member_id").references(() => members.id, { onDelete: "set null" }),
    /** 作業に関わる人（シートの文字そのまま）と、一致したメンバー。 */
    collaboratorsText: text("collaborators_text"),
    collaboratorMemberIds: integer("collaborator_member_ids").array().notNull().default(sql`'{}'::integer[]`),
    priority: text("priority"),
    startDate: date("start_date"),
    dueDate: date("due_date"),
    status: text("status"),
    delayText: text("delay_text"),
    note: text("note"),
    /** 基準の期日（計画）。 */
    baselineDue: date("baseline_due"),
    /** 期日の記入者（タスク一覧だけ）。 */
    dueEnteredBy: text("due_entered_by"),
    /** 「完了・停止」タブの行か。 */
    inArchiveTab: boolean("in_archive_tab").notNull(),
    sortOrder: integer("sort_order").notNull(),
  },
  (t) => [index("sheet_tasks_company_idx").on(t.companyId, t.sortOrder)],
);

export type CompanySheetSync = typeof companySheetSyncs.$inferSelect;
export type SheetProject = typeof sheetProjects.$inferSelect;
export type SheetTask = typeof sheetTasks.$inferSelect;

// ─── 組織図（スプレッドシート「組織図」の写し。読み取り専用。spec「組織図」・lib/org/） ──────────
// 管理者が「読み直す」を押したときだけ入れ替える。1 行だけの表（id = 1）。

/**
 * 組織図の読み込み元と、最後に読み込んだ組織図（lib/org/chart.ts の OrgChart を 1 つの jsonb で丸ごと）。
 * 読み込みに失敗したときは chart を残したまま ok = false と error を書く。
 */
export const orgChart = pgTable(
  "org_chart",
  {
    id: integer("id").primaryKey().default(1),
    /** 読み込むスプレッドシートの ID（URL から抜き出したもの）。 */
    spreadsheetId: text("spreadsheet_id"),
    /** 読み込むタブ（URL の gid）。null なら表示中のタブの先頭。 */
    sheetGid: integer("sheet_gid"),
    /** 最後に読み込んだタブの名前（画面の表示用）。 */
    sheetTitle: text("sheet_title"),
    /** 最後に読み込めた組織図（lib/org/chart.ts の OrgChart）。 */
    chart: jsonb("chart"),
    /** 最後に読みにいった日時（成功・失敗とも）。 */
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    ok: boolean("ok"),
    error: text("error"),
    /** 最後に組織図を入れ替えられた日時。 */
    lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
    /** 読み込みの警告（読めなかったセル・結びつかなかった職制など）。 */
    warnings: jsonb("warnings").notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [check("org_chart_single_row", sql`${t.id} = 1`)],
);

export type OrgChartRow = typeof orgChart.$inferSelect;

/**
 * Notion への写し（lib/notion。docs/spec.md §13）。職制ハブが正で、Notion は Claude・Duet が現状を読むための見るだけの写し。
 * notion_databases：写し先の DB（職制ごとにプロジェクト・タスクの 2 つ）。親ページ（env NOTION_PARENT_PAGE_ID）の下に初回に作って ID を覚える。
 */
export const notionKindEnum = pgEnum("notion_kind", ["project", "task"]);
export type NotionKind = (typeof notionKindEnum.enumValues)[number];

export const notionDatabases = pgTable(
  "notion_databases",
  {
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id, { onDelete: "cascade" }),
    kind: notionKindEnum("kind").notNull(),
    /** 作った親ページ。親ページの env を変えたら作り直す。 */
    parentPageId: text("parent_page_id").notNull(),
    databaseId: text("database_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.shokuseiId, t.kind] })],
);

/** 写した行（1 行 = Notion の 1 ページ）。fingerprint が同じなら書かない（書き込みの回数を抑える）。 */
export const notionRows = pgTable(
  "notion_rows",
  {
    kind: notionKindEnum("kind").notNull(),
    localId: integer("local_id").notNull(),
    /** 書いた先の職制（その職制の DB のページ）。プロジェクトの職制が変わったら古い方を消して新しい方に作る。 */
    shokuseiId: integer("shokusei_id")
      .notNull()
      .references(() => shokusei.id, { onDelete: "cascade" }),
    pageId: text("page_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.localId] })],
);
