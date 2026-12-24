-- 会社DB（docs/spec.md「会社DB」）：会社のタスク表スプレッドシートを毎朝写す読み取り専用の表。
-- companies.task_sheet_id：読み込むスプレッドシートの ID（null なら会社DB を出さない）。
-- company_sheet_syncs：会社ごとの最後の読み込み。sheet_projects / sheet_tasks：写し（読み込みのたびに会社ごとに全件入れ替え）。職制の projects / tasks とはつながない。
CREATE TABLE "company_sheet_syncs" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	"ok" boolean NOT NULL,
	"error" text,
	"last_ok_at" timestamp with time zone,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "company_sheet_syncs_company_id_unique" UNIQUE("company_id")
);
--> statement-breakpoint
CREATE TABLE "sheet_projects" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"pj_id" text NOT NULL,
	"division" text,
	"name" text NOT NULL,
	"goal" text,
	"owner_name" text,
	"owner_member_id" integer,
	"shokusei_label" text,
	"shokusei_id" integer,
	"status" text,
	"sort_order" integer NOT NULL,
	CONSTRAINT "sheet_projects_company_pj_uq" UNIQUE("company_id","pj_id")
);
--> statement-breakpoint
CREATE TABLE "sheet_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"task_no" text NOT NULL,
	"pj_id" text,
	"sheet_project_id" integer,
	"title" text NOT NULL,
	"done_criteria" text,
	"assignee_name" text,
	"assignee_member_id" integer,
	"collaborators_text" text,
	"collaborator_member_ids" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"priority" text,
	"start_date" date,
	"due_date" date,
	"status" text,
	"delay_text" text,
	"note" text,
	"baseline_due" date,
	"due_entered_by" text,
	"in_archive_tab" boolean NOT NULL,
	"sort_order" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "task_sheet_id" text;--> statement-breakpoint
ALTER TABLE "company_sheet_syncs" ADD CONSTRAINT "company_sheet_syncs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sheet_projects" ADD CONSTRAINT "sheet_projects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sheet_projects" ADD CONSTRAINT "sheet_projects_owner_member_id_members_id_fk" FOREIGN KEY ("owner_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sheet_projects" ADD CONSTRAINT "sheet_projects_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sheet_tasks" ADD CONSTRAINT "sheet_tasks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sheet_tasks" ADD CONSTRAINT "sheet_tasks_sheet_project_id_sheet_projects_id_fk" FOREIGN KEY ("sheet_project_id") REFERENCES "public"."sheet_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sheet_tasks" ADD CONSTRAINT "sheet_tasks_assignee_member_id_members_id_fk" FOREIGN KEY ("assignee_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sheet_tasks_company_idx" ON "sheet_tasks" USING btree ("company_id","sort_order");