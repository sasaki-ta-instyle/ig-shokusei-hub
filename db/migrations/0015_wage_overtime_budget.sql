CREATE TABLE "work_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"effective_on" date NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"break_minutes" integer NOT NULL,
	"fixed_overtime_hours" numeric(5, 1) NOT NULL,
	"overtime_premium" numeric(4, 2) NOT NULL,
	CONSTRAINT "work_rules_effective_on_unique" UNIQUE("effective_on"),
	CONSTRAINT "work_rules_time_format" CHECK ("work_rules"."start_time" ~ '^[0-2][0-9]:[0-5][0-9]$' and "work_rules"."end_time" ~ '^[0-2][0-9]:[0-5][0-9]$'),
	CONSTRAINT "work_rules_order" CHECK ("work_rules"."end_time" > "work_rules"."start_time"),
	CONSTRAINT "work_rules_break" CHECK ("work_rules"."break_minutes" >= 0),
	CONSTRAINT "work_rules_fixed_ot" CHECK ("work_rules"."fixed_overtime_hours" >= 0),
	CONSTRAINT "work_rules_premium" CHECK ("work_rules"."overtime_premium" >= 1)
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "budget_hours" numeric(7, 1);--> statement-breakpoint
ALTER TABLE "work_logs" ADD COLUMN "overtime_hours" numeric(6, 1) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_budget_hours_nonneg" CHECK ("projects"."budget_hours" is null or "projects"."budget_hours" >= 0);--> statement-breakpoint
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_overtime_range" CHECK ("work_logs"."overtime_hours" >= 0 and "work_logs"."overtime_hours" <= "work_logs"."hours" and mod("work_logs"."overtime_hours" * 2, 1) = 0);--> statement-breakpoint
INSERT INTO "work_rules" ("effective_on", "start_time", "end_time", "break_minutes", "fixed_overtime_hours", "overtime_premium") VALUES
  ('2026-04-01', '10:00', '18:00', 60, 11, 1.25),
  ('2027-04-01', '10:30', '18:00', 60, 11, 1.25)
ON CONFLICT ("effective_on") DO NOTHING;
