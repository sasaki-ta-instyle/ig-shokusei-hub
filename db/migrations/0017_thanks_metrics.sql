-- サンクスカードで「ありがとう」を送った回数・貰った回数を、タレントの指標に足す（値はサンクスカードのシステムから出す予定）。
INSERT INTO "talent_metrics" ("key", "label", "unit", "granularity", "visibility", "compare_previous", "sort_order")
VALUES
  ('thanks_sent_count', 'ありがとうを送った回数', 'count', 'month', 'line', true, 80),
  ('thanks_received_count', 'ありがとうを貰った回数', 'count', 'month', 'line', true, 90)
ON CONFLICT ("key") DO NOTHING;
