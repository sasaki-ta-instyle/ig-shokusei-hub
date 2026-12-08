CREATE TYPE "public"."budget_basis" AS ENUM('ratio', 'labor');--> statement-breakpoint
ALTER TABLE "periods" ADD COLUMN "budget_basis" "budget_basis" DEFAULT 'ratio' NOT NULL;--> statement-breakpoint
ALTER TABLE "periods" ADD COLUMN "welfare_pct" numeric(5, 2) DEFAULT '15' NOT NULL;--> statement-breakpoint
ALTER TABLE "periods" ADD COLUMN "labor_share_pct" numeric(5, 2) DEFAULT '50' NOT NULL;--> statement-breakpoint
ALTER TABLE "shokusei_rates" ADD COLUMN "base_salary" integer;--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_welfare_range" CHECK ("periods"."welfare_pct" >= 0 and "periods"."welfare_pct" <= 100);--> statement-breakpoint
ALTER TABLE "periods" ADD CONSTRAINT "periods_labor_share_range" CHECK ("periods"."labor_share_pct" > 0 and "periods"."labor_share_pct" <= 100);--> statement-breakpoint
ALTER TABLE "shokusei_rates" ADD CONSTRAINT "shokusei_rates_base_salary_nonneg" CHECK ("shokusei_rates"."base_salary" is null or "shokusei_rates"."base_salary" >= 0);