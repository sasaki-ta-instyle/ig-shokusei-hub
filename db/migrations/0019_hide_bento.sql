-- お弁当の注文率をいったん隠す（アーカイブ。値は残すので、管理 → タレントでアーカイブを解除すれば戻る）。
UPDATE "talent_metrics" SET "archived_at" = now() WHERE "key" = 'bento_order' AND "archived_at" IS NULL;
