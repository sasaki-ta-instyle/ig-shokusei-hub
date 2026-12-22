-- 代行（プロジェクトのテンプレート）と会社の月ごとの売上の実績（docs/spec.md §2・§4）。
-- company_sales_actuals：会社 × 月（1 日）の売上の実績。代行（sales_pct）の元。管理者が入れ、職制長は閲覧だけ。
-- project_agency：代行のプロジェクト（1 対 1）と数え方。project_agency_rates：率の履歴（適用日ごと。sales_pct は member_id なし、salary_share はメンバーごと）。
CREATE TYPE "public"."agency_basis" AS ENUM('sales_pct', 'salary_share');--> statement-breakpoint
CREATE TABLE "company_sales_actuals" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"month" date NOT NULL,
	"amount" integer NOT NULL,
	"created_by" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_sales_actuals_company_month_uq" UNIQUE("company_id","month"),
	CONSTRAINT "company_sales_actuals_nonneg" CHECK ("company_sales_actuals"."amount" >= 0),
	CONSTRAINT "company_sales_actuals_month_first" CHECK (extract(day from "company_sales_actuals"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "project_agency" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"basis" "agency_basis" NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_agency_rates" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"member_id" integer,
	"effective_on" date NOT NULL,
	"rate_pct" numeric(5, 2) NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_agency_rates_range" CHECK ("project_agency_rates"."rate_pct" >= 0 and "project_agency_rates"."rate_pct" <= 100)
);
--> statement-breakpoint
ALTER TABLE "company_sales_actuals" ADD CONSTRAINT "company_sales_actuals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_sales_actuals" ADD CONSTRAINT "company_sales_actuals_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agency" ADD CONSTRAINT "project_agency_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agency" ADD CONSTRAINT "project_agency_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agency_rates" ADD CONSTRAINT "project_agency_rates_project_id_project_agency_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project_agency"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agency_rates" ADD CONSTRAINT "project_agency_rates_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_agency_rates" ADD CONSTRAINT "project_agency_rates_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_agency_rates_company_uq" ON "project_agency_rates" USING btree ("project_id","effective_on") WHERE "project_agency_rates"."member_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "project_agency_rates_member_uq" ON "project_agency_rates" USING btree ("project_id","member_id","effective_on") WHERE "project_agency_rates"."member_id" is not null;