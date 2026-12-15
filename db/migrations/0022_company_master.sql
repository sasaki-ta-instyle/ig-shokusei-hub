-- 会社マスタを組織図の取引先一覧にそろえ、会社の下のブランド・プロジェクトを入れる。
-- id ではなく名前で合わせる。何回流しても同じ状態になる（あるものは名前で見つけて直し、無いものだけ足す）。
-- 業態は仮（区分はまだ決めていない）。enum の値だけを使う。

-- 1. 呼び名を正式名に（id はそのまま）。新しい名前がもうあれば触らない
UPDATE "companies" c SET "name" = r.new_name
FROM (VALUES
  ('グループ', 'INSTYLE GROUP'),
  ('メビウス', 'メビウス製薬'),
  ('マルゴット', 'Margotto e Baciare'),
  ('カヌレ虓', '虓'),
  ('カミーユ', 'Camille'),
  ('テクベン', 'TECHNO VENTURE'),
  ('Less', 'emeth')
) AS r(old_name, new_name)
WHERE c."name" = r.old_name
  AND NOT EXISTS (SELECT 1 FROM "companies" x WHERE x."name" = r.new_name);
--> statement-breakpoint

-- 2. バンプは会社ではなく INSTYLE PUBLISHING のブランド（BUMP OF CHICKEN）になるのでアーカイブ
UPDATE "companies" SET "archived_at" = now() WHERE "name" = 'バンプ' AND "archived_at" IS NULL;
--> statement-breakpoint

-- 3. 会社 37 社を組織図の順に。無ければ足し、あれば並び順・業態をそろえてアーカイブを外す
INSERT INTO "companies" ("name", "business_type", "sort_order") VALUES
  ('インスタイル', 'other', 10),
  ('crossover innovation', 'other', 20),
  ('Cloud', 'other', 30),
  ('Japan Venture Capital', 'invest', 40),
  ('Provision', 'food', 50),
  ('鮨 とみ田', 'food', 60),
  ('GLOBAL NETWORKS', 'other', 70),
  ('ALL TO ZERO', 'other', 80),
  ('TRICRUX', 'other', 90),
  ('INSTYLE GROUP', 'other', 100),
  ('INSTYLE PUBLISHING', 'other', 110),
  ('AIR RACE JAPAN', 'other', 120),
  ('X GAMES', 'other', 130),
  ('PROBITY', 'other', 140),
  ('VERITE', 'other', 150),
  ('WSI', 'other', 160),
  ('RSVP', 'other', 170),
  ('LtOVES', 'other', 180),
  ('OUTLIER', 'other', 190),
  ('PSC', 'other', 200),
  ('AWAI', 'cosme', 210),
  ('TECHNO VENTURE', 'other', 220),
  ('メビウス製薬', 'cosme', 230),
  ('UNDERSTAND', 'other', 240),
  ('SO MOVE', 'other', 250),
  ('ZINZIBU', 'other', 260),
  ('ILLUMS', 'other', 270),
  ('Margotto e Baciare', 'food', 280),
  ('FEARLESS', 'other', 290),
  ('BED j.w. FORD', 'apparel', 300),
  ('DIET BUTCHER', 'apparel', 310),
  ('Nombre Premier', 'other', 320),
  ('emeth', 'other', 330),
  ('きぬ川', 'food', 340),
  ('焼鶏S', 'food', 350),
  ('Camille', 'food', 360),
  ('虓', 'food', 370)
ON CONFLICT ("name") DO UPDATE SET
  "business_type" = EXCLUDED."business_type",
  "sort_order" = EXCLUDED."sort_order",
  "archived_at" = NULL;
--> statement-breakpoint

-- 4. ブランド・プロジェクト 15 件（会社ごとに組織図の順）。会社 + 名前が同じものは足さない
INSERT INTO "brands" ("company_id", "name", "sort_order")
SELECT c."id", b.name, b.sort_order
FROM (VALUES
  ('Provision', '品品', 10),
  ('INSTYLE GROUP', '43F', 10),
  ('INSTYLE PUBLISHING', 'BUMP OF CHICKEN', 10),
  ('INSTYLE PUBLISHING', 'ニック式英会話', 20),
  ('INSTYLE PUBLISHING', 'IGアプリ', 30),
  ('INSTYLE PUBLISHING', 'Kick Stone', 40),
  ('PSC', 'silk soda', 10),
  ('メビウス製薬', 'SIMIUS', 10),
  ('メビウス製薬', 'TRIPURE', 20),
  ('メビウス製薬', 'UPTIS', 30),
  ('メビウス製薬', 'STYLE HOMME', 40),
  ('メビウス製薬', 'DR.SAITO', 50),
  ('FEARLESS', 'Sedai Coffee', 10),
  ('emeth', 'SUBU/Beyond Basics', 10),
  ('焼鶏S', 'らーめん茂治', 10)
) AS b(company, name, sort_order)
JOIN "companies" c ON c."name" = b.company
ON CONFLICT ("company_id", "name") DO NOTHING;
