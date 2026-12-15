ALTER TYPE "public"."expense_kind" ADD VALUE 'staff';--> statement-breakpoint
CREATE TABLE "member_allowances" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"effective_on" date NOT NULL,
	"dc_monthly" integer DEFAULT 0 NOT NULL,
	"housing_monthly" integer DEFAULT 0 NOT NULL,
	"commute_monthly" integer DEFAULT 0 NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_allowances_member_effective_uq" UNIQUE("member_id","effective_on"),
	CONSTRAINT "member_allowances_nonneg" CHECK ("member_allowances"."dc_monthly" >= 0 and "member_allowances"."housing_monthly" >= 0 and "member_allowances"."commute_monthly" >= 0)
);
--> statement-breakpoint
CREATE TABLE "member_tools" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"name" text NOT NULL,
	"effective_on" date NOT NULL,
	"monthly_amount" integer NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_tools_member_name_effective_uq" UNIQUE("member_id","name","effective_on"),
	CONSTRAINT "member_tools_nonneg" CHECK ("member_tools"."monthly_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "per_head_costs" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"effective_on" date NOT NULL,
	"monthly_amount" integer NOT NULL,
	CONSTRAINT "per_head_costs_name_effective_uq" UNIQUE("name","effective_on"),
	CONSTRAINT "per_head_costs_nonneg" CHECK ("per_head_costs"."monthly_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "shokusei_tools" (
	"id" serial PRIMARY KEY NOT NULL,
	"shokusei_id" integer NOT NULL,
	"name" text NOT NULL,
	"effective_on" date NOT NULL,
	"monthly_amount" integer NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shokusei_tools_shokusei_name_effective_uq" UNIQUE("shokusei_id","name","effective_on"),
	CONSTRAINT "shokusei_tools_nonneg" CHECK ("shokusei_tools"."monthly_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "member_allowances" ADD CONSTRAINT "member_allowances_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_allowances" ADD CONSTRAINT "member_allowances_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_tools" ADD CONSTRAINT "member_tools_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_tools" ADD CONSTRAINT "member_tools_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shokusei_tools" ADD CONSTRAINT "shokusei_tools_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shokusei_tools" ADD CONSTRAINT "shokusei_tools_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;