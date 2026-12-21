-- 雇用区分の履歴（社員 / 社員以外）。社員以外（アルバイト・派遣・業務委託）の週は、職制 PL で人件費に入れず社員以外の人件費で持つ。
-- 行が無いメンバーは社員（今までどおり）。メンバーを消すと一緒に消える。
CREATE TYPE "public"."employment_category" AS ENUM('employee', 'non_employee');--> statement-breakpoint
CREATE TABLE "employment_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"effective_on" date NOT NULL,
	"category" "employment_category" NOT NULL,
	"note" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employment_changes_member_effective_uq" UNIQUE("member_id","effective_on")
);
--> statement-breakpoint
ALTER TABLE "employment_changes" ADD CONSTRAINT "employment_changes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employment_changes" ADD CONSTRAINT "employment_changes_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;