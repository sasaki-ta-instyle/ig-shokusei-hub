-- 職制ハブのメンバーと社員台帳（hr_people）を 1 人 1 行にする。docs/spec.md §9。
-- 1. アーカイブしていないメンバーには、ひも付いた社員がちょうど 1 人いる（無ければここで作る）
-- 2. ひも付いた組は項目ごとに持ち主を決める：名前・メールはメンバー、入社日は社員（members.hire_date は社員の入社日の写し）
--    社員の入社日が空でメンバーに入社日があるときだけ、メンバーの値を社員に入れてからそろえる
-- 3. 1 が崩れる書き込みは、トランザクションの終わり（COMMIT）で DB が止める（members_have_person）
INSERT INTO "hr_people" ("name", "email", "emails", "department", "status", "join_date", "member_id")
SELECT m."name", m."email",
       CASE WHEN m."email" IS NULL THEN '{}'::text[] ELSE ARRAY[lower(m."email")] END,
       s."name", 'ACTIVE', m."hire_date", m."id"
  FROM "members" m
  LEFT JOIN "shokusei" s ON s."id" = m."primary_shokusei_id"
 WHERE m."archived_at" IS NULL
   AND NOT EXISTS (SELECT 1 FROM "hr_people" p WHERE p."member_id" = m."id")
 ORDER BY m."sort_order", m."id";
--> statement-breakpoint
UPDATE "hr_people" p
   SET "name" = m."name",
       "email" = m."email",
       "emails" = CASE
         WHEN m."email" IS NULL OR lower(m."email") = ANY (p."emails") THEN p."emails"
         ELSE array_append(p."emails", lower(m."email"))
       END,
       "join_date" = COALESCE(p."join_date", m."hire_date"),
       "updated_at" = now()
  FROM "members" m
 WHERE m."id" = p."member_id"
   AND (p."name" IS DISTINCT FROM m."name"
        OR p."email" IS DISTINCT FROM m."email"
        OR (m."email" IS NOT NULL AND NOT (lower(m."email") = ANY (p."emails")))
        OR (p."join_date" IS NULL AND m."hire_date" IS NOT NULL));
--> statement-breakpoint
UPDATE "members" m
   SET "hire_date" = p."join_date"
  FROM "hr_people" p
 WHERE p."member_id" = m."id"
   AND m."hire_date" IS DISTINCT FROM p."join_date";
--> statement-breakpoint
CREATE FUNCTION "members_have_person_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mid integer;
BEGIN
  IF TG_TABLE_NAME = 'members' THEN
    mid := NEW."id";
  ELSE
    mid := OLD."member_id";
  END IF;
  IF mid IS NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM "members" m WHERE m."id" = mid AND m."archived_at" IS NULL)
     AND NOT EXISTS (SELECT 1 FROM "hr_people" p WHERE p."member_id" = mid) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'members_have_person',
      MESSAGE = format('職制ハブのメンバー（id %s）にひも付いた社員がいません', mid);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "members_have_person"
  AFTER INSERT OR UPDATE OF "archived_at" ON "members"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "members_have_person_check"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "hr_people_keep_member_person"
  AFTER UPDATE OF "member_id" OR DELETE ON "hr_people"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "members_have_person_check"();
