-- 雇用区分を「社員 / 社員以外」から「社員 / アルバイト / 派遣 / 業務委託」に分ける（社員以外 = 社員でないもの全部。lib/pl/wage.ts の isNonEmployee）。
-- 前の社員以外（non_employee）の行は、メモに派遣・業務委託とあればそれに、ほかはアルバイトにする。
ALTER TABLE "public"."employment_changes" ALTER COLUMN "category" SET DATA TYPE text;--> statement-breakpoint
UPDATE "public"."employment_changes" SET "category" = CASE
  WHEN coalesce("note", '') LIKE '%派遣%' THEN 'dispatch'
  WHEN coalesce("note", '') LIKE '%業務委託%' THEN 'contractor'
  ELSE 'part_time'
END WHERE "category" = 'non_employee';--> statement-breakpoint
DROP TYPE "public"."employment_category";--> statement-breakpoint
CREATE TYPE "public"."employment_category" AS ENUM('employee', 'part_time', 'dispatch', 'contractor');--> statement-breakpoint
ALTER TABLE "public"."employment_changes" ALTER COLUMN "category" SET DATA TYPE "public"."employment_category" USING "category"::"public"."employment_category";
