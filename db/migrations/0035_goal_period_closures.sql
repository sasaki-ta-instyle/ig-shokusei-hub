-- 目標シートの期の締め（1 期 1 行。行があれば締めた期で、誰もシートを書けない）。
CREATE TABLE "goal_period_closures" (
	"period_code" text PRIMARY KEY NOT NULL,
	"closed_by" integer NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "goal_period_closures" ADD CONSTRAINT "goal_period_closures_period_code_periods_code_fk" FOREIGN KEY ("period_code") REFERENCES "public"."periods"("code") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "goal_period_closures" ADD CONSTRAINT "goal_period_closures_closed_by_members_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;