-- 目標シートの入力期限（期ごとに 1 つ。任意）。管理 → 期で入れる。
-- 入れた期だけ、毎朝の通知に目標シートの未入力を 7 日前・3 日前・当日・期限切れで出す（docs/spec.md §10）。無い期は出さない。
ALTER TABLE "periods" ADD COLUMN "goal_due_date" date;