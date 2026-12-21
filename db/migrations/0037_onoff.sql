-- 入退社（/onoff）。ig-onoff の表を hr_ 始まりで 1 対 1 に移す（docs/onoff.md）。社員台帳は members とは別で、member_id で任意にひも付く。
-- members に「労務・総務」の印（is_backoffice）と Slack のユーザー ID を足す。
CREATE TYPE "public"."hr_account_status" AS ENUM('ACTIVE', 'STOPPED', 'DELETED');--> statement-breakpoint
CREATE TYPE "public"."hr_anchor" AS ENUM('NONE', 'JOIN_DATE', 'LAST_DAY', 'LEAVE_DATE');--> statement-breakpoint
CREATE TYPE "public"."hr_case_kind" AS ENUM('JOIN', 'LEAVE');--> statement-breakpoint
CREATE TYPE "public"."hr_case_status" AS ENUM('ACTIVE', 'DONE', 'CANCELED');--> statement-breakpoint
CREATE TYPE "public"."hr_intake_status" AS ENUM('REQUESTED', 'NEW', 'IMPORTED', 'DISMISSED');--> statement-breakpoint
CREATE TYPE "public"."hr_person_status" AS ENUM('ACTIVE', 'LEFT');--> statement-breakpoint
CREATE TYPE "public"."hr_service_action" AS ENUM('CREATE', 'DELETE');--> statement-breakpoint
CREATE TYPE "public"."hr_task_status" AS ENUM('TODO', 'DONE', 'NA');--> statement-breakpoint
CREATE TABLE "hr_account_sets" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"service_ids" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_account_sets_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "hr_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"service_id" integer NOT NULL,
	"person_id" integer,
	"display_name" text NOT NULL,
	"login_id" text,
	"status" "hr_account_status" DEFAULT 'ACTIVE' NOT NULL,
	"started_at" date,
	"ended_at" date,
	"attrs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"created_by_task_id" integer,
	"deleted_by_task_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_assets" (
	"id" serial PRIMARY KEY NOT NULL,
	"category" text NOT NULL,
	"asset_no" text,
	"status" text NOT NULL,
	"name" text,
	"spec" text,
	"person_id" integer,
	"holder" text,
	"place" text,
	"phone" text,
	"attrs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" integer,
	"actor_name" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" integer,
	"person_id" integer,
	"service_id" integer,
	"action" text NOT NULL,
	"summary" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_case_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"case_id" integer NOT NULL,
	"template_id" integer,
	"team_id" integer NOT NULL,
	"timing" text NOT NULL,
	"category" text,
	"title" text NOT NULL,
	"done_condition" text,
	"anchor" "hr_anchor" NOT NULL,
	"offset_days" integer DEFAULT 0 NOT NULL,
	"business_days" boolean DEFAULT false NOT NULL,
	"input_key" text,
	"service_id" integer,
	"service_action" "hr_service_action",
	"sort_order" integer DEFAULT 0 NOT NULL,
	"due_date" date,
	"due_overridden" boolean DEFAULT false NOT NULL,
	"assignee_id" integer,
	"status" "hr_task_status" DEFAULT 'TODO' NOT NULL,
	"note" text,
	"done_at" timestamp with time zone,
	"done_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_cases" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" "hr_case_kind" NOT NULL,
	"person_id" integer,
	"name" text NOT NULL,
	"name_kana" text,
	"name_roman" text,
	"company" text NOT NULL,
	"department" text,
	"employment" text NOT NULL,
	"color" text,
	"join_date" date,
	"last_work_date" date,
	"leave_date" date,
	"status" "hr_case_status" DEFAULT 'ACTIVE' NOT NULL,
	"note" text,
	"intake_token" text,
	"intake_submitted_at" timestamp with time zone,
	"intake_by" text,
	"intake_note" text,
	"email" text,
	"dialpad" text,
	"pc_asset_no" text,
	"jinjer" jsonb,
	"created_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_intake_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"label" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_intake_links_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "hr_intake_submissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"link_id" integer,
	"request_token" text,
	"requested_at" timestamp with time zone,
	"requested_by" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitter_name" text NOT NULL,
	"name" text NOT NULL,
	"join_date" date,
	"data" jsonb NOT NULL,
	"status" "hr_intake_status" DEFAULT 'NEW' NOT NULL,
	"case_id" integer,
	"handled_at" timestamp with time zone,
	"handled_by_id" integer
);
--> statement-breakpoint
CREATE TABLE "hr_people" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"name_kana" text,
	"email" text,
	"emails" text[] DEFAULT '{}'::text[] NOT NULL,
	"company" text,
	"department" text,
	"employment" text,
	"employee_no" text,
	"status" "hr_person_status" DEFAULT 'ACTIVE' NOT NULL,
	"join_date" date,
	"leave_date" date,
	"note" text,
	"member_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_people_member_id_unique" UNIQUE("member_id")
);
--> statement-breakpoint
CREATE TABLE "hr_services" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"team_id" integer NOT NULL,
	"admin_url" text,
	"seat_limit" integer,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"employments" text[] DEFAULT '{}'::text[] NOT NULL,
	"companies" text[] DEFAULT '{}'::text[] NOT NULL,
	"auto_tasks" boolean DEFAULT true NOT NULL,
	"renewal_date" date,
	"billing" text,
	"unit_price" integer,
	"fixed_price" integer,
	"checked_at" date,
	"checked_by" text,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_services_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "hr_task_templates" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" "hr_case_kind" NOT NULL,
	"team_id" integer NOT NULL,
	"timing" text NOT NULL,
	"category" text,
	"title" text NOT NULL,
	"done_condition" text,
	"anchor" "hr_anchor" NOT NULL,
	"offset_days" integer DEFAULT 0 NOT NULL,
	"business_days" boolean DEFAULT false NOT NULL,
	"employments" text[] DEFAULT '{}'::text[] NOT NULL,
	"companies" text[] DEFAULT '{}'::text[] NOT NULL,
	"input_key" text,
	"service_id" integer,
	"service_action" "hr_service_action",
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_team_members" (
	"member_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	CONSTRAINT "hr_team_members_member_id_team_id_pk" PRIMARY KEY("member_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "hr_teams" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"default_assignee_id" integer,
	CONSTRAINT "hr_teams_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "is_backoffice" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "slack_user_id" text;--> statement-breakpoint
ALTER TABLE "hr_accounts" ADD CONSTRAINT "hr_accounts_service_id_hr_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."hr_services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_accounts" ADD CONSTRAINT "hr_accounts_person_id_hr_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."hr_people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_assets" ADD CONSTRAINT "hr_assets_person_id_hr_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."hr_people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_audit_logs" ADD CONSTRAINT "hr_audit_logs_actor_id_members_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_case_tasks" ADD CONSTRAINT "hr_case_tasks_case_id_hr_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."hr_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_case_tasks" ADD CONSTRAINT "hr_case_tasks_template_id_hr_task_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."hr_task_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_case_tasks" ADD CONSTRAINT "hr_case_tasks_team_id_hr_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."hr_teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_case_tasks" ADD CONSTRAINT "hr_case_tasks_service_id_hr_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."hr_services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_case_tasks" ADD CONSTRAINT "hr_case_tasks_assignee_id_members_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_case_tasks" ADD CONSTRAINT "hr_case_tasks_done_by_id_members_id_fk" FOREIGN KEY ("done_by_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_cases" ADD CONSTRAINT "hr_cases_person_id_hr_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."hr_people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_cases" ADD CONSTRAINT "hr_cases_created_by_id_members_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_intake_submissions" ADD CONSTRAINT "hr_intake_submissions_link_id_hr_intake_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."hr_intake_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_intake_submissions" ADD CONSTRAINT "hr_intake_submissions_case_id_hr_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."hr_cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_intake_submissions" ADD CONSTRAINT "hr_intake_submissions_handled_by_id_members_id_fk" FOREIGN KEY ("handled_by_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_people" ADD CONSTRAINT "hr_people_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_services" ADD CONSTRAINT "hr_services_team_id_hr_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."hr_teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_task_templates" ADD CONSTRAINT "hr_task_templates_team_id_hr_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."hr_teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_task_templates" ADD CONSTRAINT "hr_task_templates_service_id_hr_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."hr_services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_team_members" ADD CONSTRAINT "hr_team_members_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_team_members" ADD CONSTRAINT "hr_team_members_team_id_hr_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."hr_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_teams" ADD CONSTRAINT "hr_teams_default_assignee_id_members_id_fk" FOREIGN KEY ("default_assignee_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hr_accounts_service_status_idx" ON "hr_accounts" USING btree ("service_id","status");--> statement-breakpoint
CREATE INDEX "hr_accounts_person_idx" ON "hr_accounts" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "hr_assets_person_idx" ON "hr_assets" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "hr_assets_category_status_idx" ON "hr_assets" USING btree ("category","status");--> statement-breakpoint
CREATE INDEX "hr_assets_asset_no_idx" ON "hr_assets" USING btree ("asset_no");--> statement-breakpoint
CREATE INDEX "hr_audit_logs_at_idx" ON "hr_audit_logs" USING btree ("at");--> statement-breakpoint
CREATE INDEX "hr_audit_logs_person_idx" ON "hr_audit_logs" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "hr_audit_logs_service_idx" ON "hr_audit_logs" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "hr_case_tasks_case_idx" ON "hr_case_tasks" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "hr_case_tasks_assignee_status_idx" ON "hr_case_tasks" USING btree ("assignee_id","status");--> statement-breakpoint
CREATE INDEX "hr_case_tasks_team_status_idx" ON "hr_case_tasks" USING btree ("team_id","status");--> statement-breakpoint
CREATE INDEX "hr_case_tasks_status_due_idx" ON "hr_case_tasks" USING btree ("status","due_date");--> statement-breakpoint
CREATE INDEX "hr_cases_status_kind_idx" ON "hr_cases" USING btree ("status","kind");--> statement-breakpoint
CREATE INDEX "hr_cases_intake_token_idx" ON "hr_cases" USING btree ("intake_token");--> statement-breakpoint
CREATE INDEX "hr_intake_submissions_status_submitted_idx" ON "hr_intake_submissions" USING btree ("status","submitted_at");--> statement-breakpoint
CREATE INDEX "hr_intake_submissions_request_token_idx" ON "hr_intake_submissions" USING btree ("request_token");--> statement-breakpoint
CREATE INDEX "hr_people_status_idx" ON "hr_people" USING btree ("status");--> statement-breakpoint
CREATE INDEX "hr_task_templates_kind_active_idx" ON "hr_task_templates" USING btree ("kind","active");