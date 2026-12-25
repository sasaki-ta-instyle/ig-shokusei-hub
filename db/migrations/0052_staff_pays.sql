CREATE TYPE "public"."staff_pay_basis" AS ENUM('hourly', 'monthly');--> statement-breakpoint
CREATE TABLE "staff_pays" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"effective_on" date NOT NULL,
	"basis" "staff_pay_basis" NOT NULL,
	"amount" integer NOT NULL,
	"note" text,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_pays_member_effective_uq" UNIQUE("member_id","effective_on"),
	CONSTRAINT "staff_pays_amount_nonneg" CHECK ("staff_pays"."amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "staff_pays" ADD CONSTRAINT "staff_pays_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_pays" ADD CONSTRAINT "staff_pays_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;