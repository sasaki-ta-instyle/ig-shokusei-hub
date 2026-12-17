-- 有休消化率を「年ごと（基準日＝入社日の応当日から 1 年）・消化/付与（◯/◯）」、フレックス・テレワークチケットを「月ごと・使用/所持（◯/◯）」にする。
-- 単位に ratio、区切りに year を足す。ADD VALUE で足した値は同じトランザクションでは使えない（0023 と同じ理由）ので、
-- 新しい型を作って列を付け替える。
CREATE TYPE "public"."talent_unit_v2" AS ENUM('percent', 'count', 'score', 'days', 'hours', 'ratio');
--> statement-breakpoint
ALTER TABLE "talent_metrics" ALTER COLUMN "unit" TYPE "public"."talent_unit_v2" USING "unit"::text::"public"."talent_unit_v2";
--> statement-breakpoint
DROP TYPE "public"."talent_unit";
--> statement-breakpoint
ALTER TYPE "public"."talent_unit_v2" RENAME TO "talent_unit";
--> statement-breakpoint
CREATE TYPE "public"."talent_granularity_v2" AS ENUM('month', 'half', 'year');
--> statement-breakpoint
ALTER TABLE "talent_metrics" ALTER COLUMN "granularity" TYPE "public"."talent_granularity_v2" USING "granularity"::text::"public"."talent_granularity_v2";
--> statement-breakpoint
DROP TYPE "public"."talent_granularity";
--> statement-breakpoint
ALTER TYPE "public"."talent_granularity_v2" RENAME TO "talent_granularity";
--> statement-breakpoint
ALTER TABLE "talent_metric_values" ADD COLUMN "total" numeric(10, 2);
--> statement-breakpoint
UPDATE "talent_metrics" SET "unit" = 'ratio', "granularity" = 'year' WHERE "key" = 'paid_leave_usage';
--> statement-breakpoint
-- これまでの値は消化率（％）で、メモに「基準日YYYY/M/D〜 取得X日/付与Y日」が入っている。
-- 取得 → value、基準日の年 → period_key に移す。付与日数は入社日と付与表から出す（lib/talent/paid-leave.ts）ので total は空のまま。
-- 基準日・日数は画面に出るのでメモから外し、「12/17時点」だけ残す。
UPDATE "talent_metric_values" AS v
SET
  "value" = substring(v."note" from '取得([0-9]+(?:\.[0-9]+)?)日')::numeric,
  "period_key" = coalesce(substring(v."note" from '基準日([0-9]{4})/'), substring(v."period_key" from 1 for 4)),
  "note" = nullif(btrim(regexp_replace(v."note", '^\s*基準日[0-9/]+〜\s*取得[0-9.]+日/付与[0-9.]+日\s*[（(]?([^）)]*)[）)]?\s*$', '\1')), '')
FROM "talent_metrics" AS m
WHERE m."id" = v."metric_id" AND m."key" = 'paid_leave_usage'
  AND v."note" ~ '取得[0-9.]+日/付与[0-9.]+日';
--> statement-breakpoint
-- メモに日数の無い値は日数に直せないので、年だけ移して消化率をメモに残す（値は 0・付与はまだ）。
UPDATE "talent_metric_values" AS v
SET
  "note" = btrim(concat('消化率 ', v."value"::text, '%（日数に直していない）', coalesce(' ' || v."note", ''))),
  "value" = 0,
  "period_key" = substring(v."period_key" from 1 for 4)
FROM "talent_metrics" AS m
WHERE m."id" = v."metric_id" AND m."key" = 'paid_leave_usage'
  AND v."period_key" ~ '^[0-9]{4}H[12]$';
--> statement-breakpoint
-- フレックス・テレワークチケットを「月ごと・使用/所持（◯/◯）」にし、今期と前期を並べる。所持枚数はグレードから出す（lib/talent/tickets.ts）。
-- これまでの半期の値は月に分けられないので、そのまま残す（人のページの「これまでの値」に出る）。
UPDATE "talent_metrics" SET "unit" = 'ratio', "granularity" = 'month', "compare_previous" = true
WHERE "key" IN ('flex_ticket_count', 'telework_ticket_count');
