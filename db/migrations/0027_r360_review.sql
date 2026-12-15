CREATE TYPE "public"."r360_assignment_kind" AS ENUM('self', 'peer');--> statement-breakpoint
CREATE TYPE "public"."r360_cycle_status" AS ENUM('draft', 'open', 'closed');--> statement-breakpoint
CREATE TABLE "r360_answers" (
	"id" serial PRIMARY KEY NOT NULL,
	"assignment_id" integer NOT NULL,
	"question_no" smallint NOT NULL,
	"value" smallint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "r360_answers_assignment_question_uq" UNIQUE("assignment_id","question_no"),
	CONSTRAINT "r360_answers_question_no_range" CHECK ("r360_answers"."question_no" between 1 and 111),
	CONSTRAINT "r360_answers_value_01" CHECK ("r360_answers"."value" in (0, 1))
);
--> statement-breakpoint
CREATE TABLE "r360_assignments" (
	"id" serial PRIMARY KEY NOT NULL,
	"cycle_id" integer NOT NULL,
	"rater_id" integer NOT NULL,
	"ratee_id" integer NOT NULL,
	"kind" "r360_assignment_kind" NOT NULL,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "r360_assignments_cycle_rater_ratee_uq" UNIQUE("cycle_id","rater_id","ratee_id"),
	CONSTRAINT "r360_assignments_kind_matches" CHECK (("r360_assignments"."kind" = 'self') = ("r360_assignments"."rater_id" = "r360_assignments"."ratee_id"))
);
--> statement-breakpoint
CREATE TABLE "r360_comments" (
	"assignment_id" integer PRIMARY KEY NOT NULL,
	"free1" text DEFAULT '' NOT NULL,
	"free2" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "r360_cycle_people" (
	"cycle_id" integer NOT NULL,
	"member_id" integer NOT NULL,
	"lead_member_id" integer,
	"in_trio" boolean NOT NULL,
	CONSTRAINT "r360_cycle_people_cycle_id_member_id_pk" PRIMARY KEY("cycle_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "r360_cycles" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"period_key" text NOT NULL,
	"status" "r360_cycle_status" DEFAULT 'draft' NOT NULL,
	"opened_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "r360_cycles_period_key_format" CHECK ("r360_cycles"."period_key" ~ '^[0-9]{4}H[12]$'),
	CONSTRAINT "r360_cycles_name_not_blank" CHECK (length(trim("r360_cycles"."name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "r360_answers" ADD CONSTRAINT "r360_answers_assignment_id_r360_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."r360_assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_assignments" ADD CONSTRAINT "r360_assignments_rater_id_members_id_fk" FOREIGN KEY ("rater_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_assignments" ADD CONSTRAINT "r360_assignments_ratee_id_members_id_fk" FOREIGN KEY ("ratee_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_assignments" ADD CONSTRAINT "r360_assignments_rater_fk" FOREIGN KEY ("cycle_id","rater_id") REFERENCES "public"."r360_cycle_people"("cycle_id","member_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_assignments" ADD CONSTRAINT "r360_assignments_ratee_fk" FOREIGN KEY ("cycle_id","ratee_id") REFERENCES "public"."r360_cycle_people"("cycle_id","member_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_comments" ADD CONSTRAINT "r360_comments_assignment_id_r360_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."r360_assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_cycle_people" ADD CONSTRAINT "r360_cycle_people_cycle_id_r360_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."r360_cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_cycle_people" ADD CONSTRAINT "r360_cycle_people_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_cycle_people" ADD CONSTRAINT "r360_cycle_people_lead_member_id_members_id_fk" FOREIGN KEY ("lead_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "r360_cycles_one_open_uq" ON "r360_cycles" USING btree ("status") WHERE "r360_cycles"."status" = 'open';