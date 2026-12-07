CREATE TYPE "public"."business_type" AS ENUM('cosme', 'food', 'apparel', 'invest', 'other');--> statement-breakpoint
CREATE TYPE "public"."expense_kind" AS ENUM('outsource', 'tool', 'equipment', 'media', 'other');--> statement-breakpoint
CREATE TYPE "public"."expense_status" AS ENUM('planned', 'committed', 'paid');--> statement-breakpoint
CREATE TYPE "public"."judgement" AS ENUM('above', 'meet', 'below');--> statement-breakpoint
CREATE TYPE "public"."member_role" AS ENUM('admin', 'chief', 'lead', 'member');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('todo', 'waiting', 'progress', 'ok', 'caution', 'danger', 'archived');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('todo', 'doing', 'review', 'done', 'returned');--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" serial PRIMARY KEY NOT NULL,
	"shokusei_id" integer NOT NULL,
	"company_id" integer NOT NULL,
	"period_id" integer NOT NULL,
	"start_month" integer DEFAULT 1 NOT NULL,
	"end_month" integer DEFAULT 6 NOT NULL,
	CONSTRAINT "assignments_month_range" CHECK ("assignments"."start_month" between 1 and 6 and "assignments"."end_month" between 1 and 6 and "assignments"."start_month" <= "assignments"."end_month")
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"business_type" "business_type" NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "companies_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "company_budgets" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"period_id" integer NOT NULL,
	"sales_budget" integer NOT NULL,
	CONSTRAINT "company_budgets_company_period_uq" UNIQUE("company_id","period_id"),
	CONSTRAINT "company_budgets_nonneg" CHECK ("company_budgets"."sales_budget" >= 0)
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" serial PRIMARY KEY NOT NULL,
	"shokusei_id" integer NOT NULL,
	"company_id" integer,
	"project_id" integer,
	"period_id" integer NOT NULL,
	"kind" "expense_kind" NOT NULL,
	"amount" integer NOT NULL,
	"spent_on" date NOT NULL,
	"status" "expense_status" NOT NULL,
	"note" text,
	CONSTRAINT "expenses_amount_nonneg" CHECK ("expenses"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "meetings" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer,
	"title" text NOT NULL,
	"held_at" timestamp with time zone NOT NULL,
	"attendee_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"body" jsonb,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_shokusei" (
	"member_id" integer NOT NULL,
	"shokusei_id" integer NOT NULL,
	CONSTRAINT "member_shokusei_member_id_shokusei_id_pk" PRIMARY KEY("member_id","shokusei_id")
);
--> statement-breakpoint
CREATE TABLE "members" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"role" "member_role" DEFAULT 'member' NOT NULL,
	"primary_shokusei_id" integer,
	"lead_member_id" integer,
	"password_hash" text NOT NULL,
	"color" text DEFAULT 'default' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "members_name_unique" UNIQUE("name"),
	CONSTRAINT "members_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "periods" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL,
	CONSTRAINT "periods_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "plan_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"shokusei_id" integer NOT NULL,
	"period_id" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_snapshots_shokusei_period_uq" UNIQUE("shokusei_id","period_id")
);
--> statement-breakpoint
CREATE TABLE "project_members" (
	"project_id" integer NOT NULL,
	"member_id" integer NOT NULL,
	CONSTRAINT "project_members_project_id_member_id_pk" PRIMARY KEY("project_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" serial PRIMARY KEY NOT NULL,
	"shokusei_id" integer NOT NULL,
	"company_id" integer,
	"name" text NOT NULL,
	"status" "project_status" DEFAULT 'todo' NOT NULL,
	"kgi" text,
	"kgi_measure_at" date,
	"kgi_result" text,
	"start_date" date,
	"end_date" date,
	"url" text,
	"progress_note" text,
	"body" jsonb,
	"is_private" boolean DEFAULT false NOT NULL,
	"owner_member_id" integer,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ratios" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_type" "business_type" NOT NULL,
	"shokusei_id" integer NOT NULL,
	"period_id" integer NOT NULL,
	"ratio_pct" numeric(5, 2) NOT NULL,
	"media_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	CONSTRAINT "ratios_type_shokusei_period_uq" UNIQUE("business_type","shokusei_id","period_id"),
	CONSTRAINT "ratios_range" CHECK ("ratios"."ratio_pct" >= 0 and "ratios"."ratio_pct" <= 100),
	CONSTRAINT "ratios_media_le_ratio" CHECK ("ratios"."media_pct" >= 0 and "ratios"."media_pct" <= "ratios"."ratio_pct")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shokusei" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT 'default' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "shokusei_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "shokusei_rates" (
	"id" serial PRIMARY KEY NOT NULL,
	"shokusei_id" integer NOT NULL,
	"period_id" integer NOT NULL,
	"hourly_rate" integer NOT NULL,
	CONSTRAINT "shokusei_rates_shokusei_period_uq" UNIQUE("shokusei_id","period_id"),
	CONSTRAINT "shokusei_rates_rate_nonneg" CHECK ("shokusei_rates"."hourly_rate" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"parent_task_id" integer,
	"title" text NOT NULL,
	"assignee_member_id" integer,
	"start_date" date,
	"due_date" date,
	"completed_at" date,
	"status" "task_status" DEFAULT 'todo' NOT NULL,
	"kpi" text,
	"estimated_hours" numeric(6, 1),
	"judgement" "judgement",
	"judgement_reason" text,
	"receiver_shokusei_id" integer,
	"order_amount" integer,
	"accepted_at" date,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_order_amount_nonneg" CHECK ("tasks"."order_amount" is null or "tasks"."order_amount" >= 0),
	CONSTRAINT "tasks_estimated_nonneg" CHECK ("tasks"."estimated_hours" is null or "tasks"."estimated_hours" >= 0)
);
--> statement-breakpoint
CREATE TABLE "work_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"week_start" date NOT NULL,
	"member_id" integer NOT NULL,
	"shokusei_id" integer NOT NULL,
	"company_id" integer,
	"project_id" integer,
	"task_id" integer,
	"hours" numeric(6, 1) NOT NULL,
	"description" text NOT NULL,
	"deliverable_url" text,
	"result_note" text,
	"approved_by" integer,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_logs_hours_step" CHECK ("work_logs"."hours" > 0 and mod("work_logs"."hours" * 2, 1) = 0),
	CONSTRAINT "work_logs_week_monday" CHECK (extract(isodow from "work_logs"."week_start") = 1)
);
--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_budgets" ADD CONSTRAINT "company_budgets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_budgets" ADD CONSTRAINT "company_budgets_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_shokusei" ADD CONSTRAINT "member_shokusei_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_shokusei" ADD CONSTRAINT "member_shokusei_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_primary_shokusei_id_shokusei_id_fk" FOREIGN KEY ("primary_shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_lead_member_id_members_id_fk" FOREIGN KEY ("lead_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_snapshots" ADD CONSTRAINT "plan_snapshots_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_snapshots" ADD CONSTRAINT "plan_snapshots_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_snapshots" ADD CONSTRAINT "plan_snapshots_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_member_id_members_id_fk" FOREIGN KEY ("owner_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratios" ADD CONSTRAINT "ratios_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ratios" ADD CONSTRAINT "ratios_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shokusei_rates" ADD CONSTRAINT "shokusei_rates_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shokusei_rates" ADD CONSTRAINT "shokusei_rates_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_task_id_tasks_id_fk" FOREIGN KEY ("parent_task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_member_id_members_id_fk" FOREIGN KEY ("assignee_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_receiver_shokusei_id_shokusei_id_fk" FOREIGN KEY ("receiver_shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_approved_by_members_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expenses_shokusei_period_idx" ON "expenses" USING btree ("shokusei_id","period_id");--> statement-breakpoint
CREATE INDEX "projects_shokusei_idx" ON "projects" USING btree ("shokusei_id");--> statement-breakpoint
CREATE INDEX "tasks_project_idx" ON "tasks" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "tasks_receiver_idx" ON "tasks" USING btree ("receiver_shokusei_id");--> statement-breakpoint
CREATE INDEX "tasks_assignee_idx" ON "tasks" USING btree ("assignee_member_id");--> statement-breakpoint
CREATE INDEX "work_logs_member_week_idx" ON "work_logs" USING btree ("member_id","week_start");--> statement-breakpoint
CREATE INDEX "work_logs_shokusei_week_idx" ON "work_logs" USING btree ("shokusei_id","week_start");