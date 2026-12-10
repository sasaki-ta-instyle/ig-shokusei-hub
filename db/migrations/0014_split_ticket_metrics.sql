-- フレックスチケットとテレワークチケットを別々の指標にし、使用率ではなく使用回数で記録する。
-- 旧 flex_ticket_usage（使用率）は値が 1 件も無いため、そのまま回数の指標に置き換える。
UPDATE "talent_metrics"
SET "key" = 'flex_ticket_count', "label" = 'フレックスチケットの使用回数', "unit" = 'count'
WHERE "key" = 'flex_ticket_usage'
  AND NOT EXISTS (SELECT 1 FROM "talent_metric_values" v WHERE v."metric_id" = "talent_metrics"."id");
--> statement-breakpoint
INSERT INTO "talent_metrics" ("key", "label", "unit", "granularity", "visibility", "compare_previous", "sort_order")
VALUES ('telework_ticket_count', 'テレワークチケットの使用回数', 'count', 'half', 'line', false, 65)
ON CONFLICT ("key") DO NOTHING;
