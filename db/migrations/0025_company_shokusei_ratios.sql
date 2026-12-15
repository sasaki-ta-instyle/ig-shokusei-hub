CREATE TABLE "company_shokusei_ratios" (
	"id" serial PRIMARY KEY NOT NULL,
	"period_id" integer NOT NULL,
	"shokusei_id" integer NOT NULL,
	"company_id" integer NOT NULL,
	"ratio_pct" numeric(12, 8),
	"fixed_amount" integer,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" integer,
	CONSTRAINT "company_shokusei_ratios_period_shokusei_company_uq" UNIQUE("period_id","shokusei_id","company_id"),
	CONSTRAINT "company_shokusei_ratios_one_of" CHECK (("company_shokusei_ratios"."ratio_pct" is not null) <> ("company_shokusei_ratios"."fixed_amount" is not null)),
	CONSTRAINT "company_shokusei_ratios_ratio_nonneg" CHECK ("company_shokusei_ratios"."ratio_pct" is null or "company_shokusei_ratios"."ratio_pct" >= 0),
	CONSTRAINT "company_shokusei_ratios_fixed_nonneg" CHECK ("company_shokusei_ratios"."fixed_amount" is null or "company_shokusei_ratios"."fixed_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "company_shokusei_ratios" ADD CONSTRAINT "company_shokusei_ratios_period_id_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_shokusei_ratios" ADD CONSTRAINT "company_shokusei_ratios_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_shokusei_ratios" ADD CONSTRAINT "company_shokusei_ratios_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_shokusei_ratios" ADD CONSTRAINT "company_shokusei_ratios_decided_by_members_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;