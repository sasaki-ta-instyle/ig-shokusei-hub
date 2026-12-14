ALTER TABLE "work_rules" ADD COLUMN "summer_leave_days" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "work_rules" ADD COLUMN "year_end_from" text DEFAULT '12-29' NOT NULL;--> statement-breakpoint
ALTER TABLE "work_rules" ADD COLUMN "year_end_to" text DEFAULT '01-03' NOT NULL;--> statement-breakpoint
ALTER TABLE "work_rules" ADD CONSTRAINT "work_rules_summer_leave" CHECK ("work_rules"."summer_leave_days" >= 0);--> statement-breakpoint
ALTER TABLE "work_rules" ADD CONSTRAINT "work_rules_year_end_format" CHECK ("work_rules"."year_end_from" ~ '^[01][0-9]-[0-3][0-9]$' and "work_rules"."year_end_to" ~ '^[01][0-9]-[0-3][0-9]$');