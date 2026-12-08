ALTER TYPE "public"."talent_unit" ADD VALUE 'hours';--> statement-breakpoint
ALTER TABLE "talent_metrics" ADD COLUMN "compare_previous" boolean DEFAULT false NOT NULL;