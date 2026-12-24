-- 職制DB と会社DB をつなぐ（docs/spec.md §11「職制DB とつなぐ」）：仮想プロジェクトの線 projects.sheet_pj_id・sheet_unlinked_at、
-- 会社DB のタスクから作ったオーダー tasks.sheet_task_no・sheet_changed_at、ログで選ぶ会社DB のタスク work_logs.sheet_task_no、
-- 職制DB への反映の結果 company_sheet_syncs.link_*。列とインデックスを足すだけで、今あるデータは書き換えない。
ALTER TABLE "company_sheet_syncs" ADD COLUMN "link_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "company_sheet_syncs" ADD COLUMN "link_status" text;--> statement-breakpoint
ALTER TABLE "company_sheet_syncs" ADD COLUMN "link_affected" integer;--> statement-breakpoint
ALTER TABLE "company_sheet_syncs" ADD COLUMN "link_linked" integer;--> statement-breakpoint
ALTER TABLE "company_sheet_syncs" ADD COLUMN "link_error" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "sheet_pj_id" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "sheet_unlinked_at" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "sheet_task_no" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "sheet_changed_at" date;--> statement-breakpoint
ALTER TABLE "work_logs" ADD COLUMN "sheet_task_no" text;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_sheet_link_uq" ON "projects" USING btree ("company_id","sheet_pj_id") WHERE "projects"."sheet_pj_id" is not null and "projects"."sheet_unlinked_at" is null and "projects"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_sheet_order_uq" ON "tasks" USING btree ("project_id","sheet_task_no") WHERE "tasks"."sheet_task_no" is not null and "tasks"."sheet_changed_at" is null;--> statement-breakpoint
ALTER TABLE "company_sheet_syncs" ADD CONSTRAINT "company_sheet_syncs_link_status" CHECK ("company_sheet_syncs"."link_status" is null or "company_sheet_syncs"."link_status" in ('applied', 'held', 'failed'));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_sheet_company" CHECK ("projects"."sheet_pj_id" is null or "projects"."company_id" is not null);--> statement-breakpoint
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_sheet_task_project" CHECK ("work_logs"."sheet_task_no" is null or "work_logs"."project_id" is not null);