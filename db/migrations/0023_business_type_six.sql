-- 業態に consult（コンサル・クリエイティブ）と media（メディア・教育・エンタメ）を足す。
-- ALTER TYPE ... ADD VALUE で足した値は、足したトランザクションがコミットされるまで使えない。
-- drizzle の migrate は未適用のマイグレーションを 1 つのトランザクションで流すので、
-- 続く 0024 で新しい値を使うと "unsafe use of new value" で止まる。
-- そのため値を足すのではなく、新しい型を作って列を付け替える（同じトランザクションで作った型の値はすぐ使える）。
CREATE TYPE "public"."business_type_v2" AS ENUM('cosme', 'food', 'apparel', 'consult', 'media', 'invest', 'other');
--> statement-breakpoint
ALTER TABLE "companies" ALTER COLUMN "business_type" TYPE "public"."business_type_v2" USING "business_type"::text::"public"."business_type_v2";
--> statement-breakpoint
ALTER TABLE "ratios" ALTER COLUMN "business_type" TYPE "public"."business_type_v2" USING "business_type"::text::"public"."business_type_v2";
--> statement-breakpoint
DROP TYPE "public"."business_type";
--> statement-breakpoint
ALTER TYPE "public"."business_type_v2" RENAME TO "business_type";
