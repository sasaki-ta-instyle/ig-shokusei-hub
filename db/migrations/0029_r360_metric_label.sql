-- タレント指標 review_360 の表示名を「360度評価」にそろえる。管理 → タレントで別の名前に変えてあるときは触らない。
UPDATE "talent_metrics" SET "label" = '360度評価' WHERE "key" = 'review_360' AND "label" = '360評価';
