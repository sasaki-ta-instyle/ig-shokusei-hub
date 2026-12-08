CREATE TYPE "public"."talent_granularity" AS ENUM('month', 'half');--> statement-breakpoint
CREATE TYPE "public"."talent_unit" AS ENUM('percent', 'count', 'score', 'days');--> statement-breakpoint
CREATE TYPE "public"."talent_visibility" AS ENUM('all', 'line', 'lead_only');--> statement-breakpoint
CREATE TABLE "compensation_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"effective_on" date NOT NULL,
	"monthly_salary" integer NOT NULL,
	"annual_salary" integer NOT NULL,
	"note" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compensation_records_member_effective_uq" UNIQUE("member_id","effective_on"),
	CONSTRAINT "compensation_records_nonneg" CHECK ("compensation_records"."monthly_salary" >= 0 and "compensation_records"."annual_salary" >= 0)
);
--> statement-breakpoint
CREATE TABLE "grade_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"effective_on" date NOT NULL,
	"grade" text NOT NULL,
	"note" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grade_changes_member_effective_uq" UNIQUE("member_id","effective_on")
);
--> statement-breakpoint
CREATE TABLE "lead_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"author_id" integer NOT NULL,
	"occurred_on" date NOT NULL,
	"scene" text NOT NULL,
	"fact" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "talent_metric_values" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"metric_id" integer NOT NULL,
	"period_key" text NOT NULL,
	"value" numeric(10, 2) NOT NULL,
	"note" text,
	"entered_by" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "talent_metric_values_member_metric_period_uq" UNIQUE("member_id","metric_id","period_key")
);
--> statement-breakpoint
CREATE TABLE "talent_metrics" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"unit" "talent_unit" NOT NULL,
	"granularity" "talent_granularity" NOT NULL,
	"visibility" "talent_visibility" DEFAULT 'line' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "talent_metrics_key_unique" UNIQUE("key"),
	CONSTRAINT "talent_metrics_key_format" CHECK ("talent_metrics"."key" ~ '^[a-z][a-z0-9_]*$')
);
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "hire_date" date;--> statement-breakpoint
ALTER TABLE "compensation_records" ADD CONSTRAINT "compensation_records_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compensation_records" ADD CONSTRAINT "compensation_records_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_changes" ADD CONSTRAINT "grade_changes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_changes" ADD CONSTRAINT "grade_changes_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_author_id_members_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "talent_metric_values" ADD CONSTRAINT "talent_metric_values_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "talent_metric_values" ADD CONSTRAINT "talent_metric_values_metric_id_talent_metrics_id_fk" FOREIGN KEY ("metric_id") REFERENCES "public"."talent_metrics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "talent_metric_values" ADD CONSTRAINT "talent_metric_values_entered_by_members_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_notes_member_idx" ON "lead_notes" USING btree ("member_id","occurred_on");