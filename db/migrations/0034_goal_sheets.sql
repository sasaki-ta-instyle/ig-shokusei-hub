-- 目標シート（1 人 1 期 1 行）。中身は jsonb で、形は lib/goals/sheet.ts の normalizeGoalSheet が決める。
CREATE TABLE "goal_sheets" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"period_code" text NOT NULL,
	"data" jsonb NOT NULL,
	"updated_by" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goal_sheets_member_period_uq" UNIQUE("member_id","period_code")
);
--> statement-breakpoint
ALTER TABLE "goal_sheets" ADD CONSTRAINT "goal_sheets_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_sheets" ADD CONSTRAINT "goal_sheets_period_code_periods_code_fk" FOREIGN KEY ("period_code") REFERENCES "public"."periods"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "goal_sheets" ADD CONSTRAINT "goal_sheets_updated_by_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;