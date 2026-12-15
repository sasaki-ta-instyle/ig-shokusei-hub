-- 業態を 6 区分 ＋ 未分類に分け直し、採用・教育（hrta）に比率を持たせ、今の期の担当表を組織図から入れる。
-- 会社は名前、職制はコードで合わせる。何回流しても同じ状態になる（無い行だけ足す・決まった値に直す）。

-- 1. 職制コードを今の体系にそろえる（hr / mk のままの DB だけ。本番と新しい DB では何もしない）
--    hr → hrga（労務・総務）と hrta（採用・教育）、mk → mkcrm（CRM・本店）と mknew（新規・モール）。
--    足した職制の社内外注の単価は元の職制と同じにする
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "shokusei" WHERE "code" = 'hr')
     AND NOT EXISTS (SELECT 1 FROM "shokusei" WHERE "code" IN ('hrga', 'hrta')) THEN
    INSERT INTO "shokusei" ("code", "name", "color", "sort_order")
    SELECT 'hrta', '採用・教育', s."color", s."sort_order" - 5 FROM "shokusei" s WHERE s."code" = 'hr';
    UPDATE "shokusei" SET "code" = 'hrga', "name" = '労務・総務' WHERE "code" = 'hr';
    INSERT INTO "shokusei_rates" ("shokusei_id", "period_id", "hourly_rate")
    SELECT n."id", r."period_id", r."hourly_rate"
    FROM "shokusei_rates" r
    JOIN "shokusei" o ON o."id" = r."shokusei_id" AND o."code" = 'hrga'
    CROSS JOIN "shokusei" n
    WHERE n."code" = 'hrta';
  END IF;
  IF EXISTS (SELECT 1 FROM "shokusei" WHERE "code" = 'mk')
     AND NOT EXISTS (SELECT 1 FROM "shokusei" WHERE "code" IN ('mkcrm', 'mknew')) THEN
    INSERT INTO "shokusei" ("code", "name", "color", "sort_order")
    SELECT 'mknew', '新規・モール', s."color", s."sort_order" + 5 FROM "shokusei" s WHERE s."code" = 'mk';
    UPDATE "shokusei" SET "code" = 'mkcrm', "name" = 'CRM・本店' WHERE "code" = 'mk';
    INSERT INTO "shokusei_rates" ("shokusei_id", "period_id", "hourly_rate")
    SELECT n."id", r."period_id", r."hourly_rate"
    FROM "shokusei_rates" r
    JOIN "shokusei" o ON o."id" = r."shokusei_id" AND o."code" = 'mkcrm'
    CROSS JOIN "shokusei" n
    WHERE n."code" = 'mknew';
  END IF;
END $$;
--> statement-breakpoint

-- 2. 会社の業態（37 社）。一覧の会社が 1 社でも無ければ止める
CREATE TEMP TABLE "_mig_company_type" ("name" text PRIMARY KEY, "business_type" text NOT NULL) ON COMMIT DROP;
--> statement-breakpoint
INSERT INTO "_mig_company_type" ("name", "business_type") VALUES
  ('AWAI', 'cosme'),
  ('メビウス製薬', 'cosme'),
  ('Provision', 'food'),
  ('鮨 とみ田', 'food'),
  ('Margotto e Baciare', 'food'),
  ('きぬ川', 'food'),
  ('焼鶏S', 'food'),
  ('Camille', 'food'),
  ('虓', 'food'),
  ('BED j.w. FORD', 'apparel'),
  ('DIET BUTCHER', 'apparel'),
  ('ILLUMS', 'apparel'),
  ('PROBITY', 'apparel'),
  ('emeth', 'apparel'),
  ('インスタイル', 'consult'),
  ('INSTYLE GROUP', 'consult'),
  ('OUTLIER', 'consult'),
  ('SO MOVE', 'consult'),
  ('UNDERSTAND', 'consult'),
  ('WSI', 'consult'),
  ('Nombre Premier', 'consult'),
  ('FEARLESS', 'consult'),
  ('INSTYLE PUBLISHING', 'media'),
  ('crossover innovation', 'media'),
  ('RSVP', 'media'),
  ('AIR RACE JAPAN', 'media'),
  ('X GAMES', 'media'),
  ('GLOBAL NETWORKS', 'media'),
  ('Japan Venture Capital', 'invest'),
  ('TECHNO VENTURE', 'invest'),
  ('VERITE', 'invest'),
  ('Cloud', 'other'),
  ('ALL TO ZERO', 'other'),
  ('TRICRUX', 'other'),
  ('LtOVES', 'other'),
  ('PSC', 'other'),
  ('ZINZIBU', 'other');
--> statement-breakpoint
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(t."name", ', ' ORDER BY t."name") INTO missing
  FROM "_mig_company_type" t
  WHERE NOT EXISTS (SELECT 1 FROM "companies" c WHERE c."name" = t."name");
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION '業態の一覧にある会社がありません: %', missing;
  END IF;
END $$;
--> statement-breakpoint
UPDATE "companies" c SET "business_type" = t."business_type"::"business_type"
FROM "_mig_company_type" t
WHERE c."name" = t."name" AND c."business_type"::text <> t."business_type";
--> statement-breakpoint

-- 3. 業態比率
-- 3-1. consult・media の比率は、どの期・どの職制も 0 / 0（仮。この業態の会社はこれまで other＝0% だったので予算は変わらない）
INSERT INTO "ratios" ("business_type", "shokusei_id", "period_id", "ratio_pct", "media_pct")
SELECT t."business_type", s."id", p."id", 0, 0
FROM (VALUES ('consult'::"business_type"), ('media'::"business_type")) AS t("business_type")
CROSS JOIN "shokusei" s
CROSS JOIN "periods" p
ON CONFLICT ("business_type", "shokusei_id", "period_id") DO NOTHING;
--> statement-breakpoint
-- 3-2. 採用・教育（hrta）は労務・総務（hrga）と同じ比率にする（仮）。hrta の行が無いか、比率が 0 のところだけ
INSERT INTO "ratios" ("business_type", "shokusei_id", "period_id", "ratio_pct", "media_pct")
SELECT g."business_type", ta."id", g."period_id", g."ratio_pct", g."media_pct"
FROM "ratios" g
JOIN "shokusei" ga ON ga."id" = g."shokusei_id" AND ga."code" = 'hrga'
CROSS JOIN "shokusei" ta
WHERE ta."code" = 'hrta'
ON CONFLICT ("business_type", "shokusei_id", "period_id") DO UPDATE SET
  "ratio_pct" = EXCLUDED."ratio_pct",
  "media_pct" = EXCLUDED."media_pct"
WHERE "ratios"."ratio_pct" = 0;
--> statement-breakpoint

-- 4. 今の期（is_current）の担当表（組織図の「クライアント」。ブランドは会社に寄せる）。期の 1〜6 か月目。
--    同じ職制・会社・期の行があれば足さない。今の期が無ければ何もしない。
--    今の期があるのに、一覧の職制コード・会社名が見つからなければ止める
CREATE TEMP TABLE "_mig_assignment" ("code" text NOT NULL, "company" text NOT NULL, PRIMARY KEY ("code", "company")) ON COMMIT DROP;
--> statement-breakpoint
INSERT INTO "_mig_assignment" ("code", "company")
SELECT l."code", a."company"
FROM (VALUES
  ('acc', ARRAY['AIR RACE JAPAN', 'ALL TO ZERO', 'AWAI', 'BED j.w. FORD', 'Camille', 'Cloud', 'crossover innovation', 'DIET BUTCHER', 'emeth', 'FEARLESS', 'GLOBAL NETWORKS', 'ILLUMS', 'INSTYLE GROUP', 'INSTYLE PUBLISHING', 'Japan Venture Capital', 'LtOVES', 'Margotto e Baciare', 'Nombre Premier', 'OUTLIER', 'PROBITY', 'Provision', 'PSC', 'RSVP', 'SO MOVE', 'TECHNO VENTURE', 'TRICRUX', 'UNDERSTAND', 'VERITE', 'WSI', 'X GAMES', 'ZINZIBU', 'インスタイル', 'きぬ川', 'メビウス製薬', '焼鶏S', '鮨 とみ田']),
  ('hrta', ARRAY['Camille', 'FEARLESS', 'ILLUMS', 'INSTYLE GROUP', 'LtOVES', 'Margotto e Baciare', 'Provision', 'VERITE', 'きぬ川', 'メビウス製薬', '焼鶏S']),
  ('hrga', ARRAY['Camille', 'FEARLESS', 'ILLUMS', 'INSTYLE GROUP', 'LtOVES', 'Margotto e Baciare', 'Provision', 'VERITE', 'きぬ川', 'メビウス製薬', '焼鶏S']),
  ('sys', ARRAY['ILLUMS', 'Nombre Premier', 'メビウス製薬']),
  ('con', ARRAY['AWAI', 'BED j.w. FORD', 'INSTYLE PUBLISHING', 'Camille', 'ILLUMS', 'LtOVES', 'Margotto e Baciare', 'OUTLIER', 'きぬ川', 'メビウス製薬', '焼鶏S']),
  ('cr', ARRAY['AWAI', 'INSTYLE PUBLISHING', 'メビウス製薬', 'INSTYLE GROUP', 'Margotto e Baciare', 'PSC', 'TECHNO VENTURE']),
  ('pdt', ARRAY['AWAI', 'INSTYLE PUBLISHING', 'メビウス製薬', 'INSTYLE GROUP', 'Margotto e Baciare', 'PSC', 'TECHNO VENTURE']),
  ('pr', ARRAY['INSTYLE GROUP', 'Margotto e Baciare', 'Provision', 'TECHNO VENTURE', 'VERITE', 'X GAMES', 'きぬ川', 'メビウス製薬', '焼鶏S', '虓']),
  ('ec', ARRAY['AWAI', 'BED j.w. FORD', 'INSTYLE PUBLISHING', 'Camille', 'DIET BUTCHER', 'emeth', 'ILLUMS', 'INSTYLE GROUP', 'LtOVES', 'Margotto e Baciare', 'PROBITY', 'Provision', 'PSC', 'VERITE', 'きぬ川', 'メビウス製薬', '焼鶏S']),
  ('mkcrm', ARRAY['AWAI', 'メビウス製薬']),
  ('mknew', ARRAY['AWAI', 'メビウス製薬']),
  ('cs', ARRAY['AWAI', 'メビウス製薬']),
  ('sales', ARRAY['DIET BUTCHER', 'emeth', 'ILLUMS', 'LtOVES', 'VERITE', 'WSI'])
) AS l("code", "companies")
CROSS JOIN LATERAL unnest(l."companies") AS a("company");
--> statement-breakpoint
DO $$
DECLARE missing text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "periods" WHERE "is_current") THEN
    RETURN;
  END IF;
  SELECT string_agg(DISTINCT x, ', ') INTO missing FROM (
    SELECT '職制 ' || a."code" AS x FROM "_mig_assignment" a
    WHERE NOT EXISTS (SELECT 1 FROM "shokusei" s WHERE s."code" = a."code")
    UNION ALL
    SELECT '会社 ' || a."company" FROM "_mig_assignment" a
    WHERE NOT EXISTS (SELECT 1 FROM "companies" c WHERE c."name" = a."company")
  ) m;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION '担当表の一覧にある職制・会社がありません: %', missing;
  END IF;
END $$;
--> statement-breakpoint
INSERT INTO "assignments" ("shokusei_id", "company_id", "period_id", "start_month", "end_month")
SELECT s."id", c."id", p."id", 1, 6
FROM "_mig_assignment" a
JOIN "shokusei" s ON s."code" = a."code"
JOIN "companies" c ON c."name" = a."company"
CROSS JOIN "periods" p
WHERE p."is_current"
  AND NOT EXISTS (
    SELECT 1 FROM "assignments" x
    WHERE x."shokusei_id" = s."id" AND x."company_id" = c."id" AND x."period_id" = p."id"
  );
