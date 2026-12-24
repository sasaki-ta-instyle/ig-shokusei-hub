-- 外部の人（docs/spec.md §3「外部」）：外部コンサル・派遣・業務委託の人を、管理者が登録したメールの Google ログインで入れる。見るだけ。
-- members.is_external・external_expires_on と、見てよい職制DB・会社DB の表 external_access。外部の人は役割・管理者などの印を持たない（CHECK）。
CREATE TABLE "external_access" (
	"id" serial PRIMARY KEY NOT NULL,
	"member_id" integer NOT NULL,
	"shokusei_id" integer,
	"company_id" integer,
	CONSTRAINT "external_access_one_target" CHECK (("external_access"."shokusei_id" is null) <> ("external_access"."company_id" is null))
);
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "is_external" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "external_expires_on" date;--> statement-breakpoint
ALTER TABLE "external_access" ADD CONSTRAINT "external_access_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_access" ADD CONSTRAINT "external_access_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_access" ADD CONSTRAINT "external_access_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_access_shokusei_uq" ON "external_access" USING btree ("member_id","shokusei_id") WHERE "external_access"."shokusei_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "external_access_company_uq" ON "external_access" USING btree ("member_id","company_id") WHERE "external_access"."company_id" is not null;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_external_plain" CHECK (not "members"."is_external" or ("members"."role" = 'member' and not "members"."is_admin" and not "members"."is_owner" and not "members"."is_backoffice" and not "members"."can_create_project"));--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_external_expires" CHECK ("members"."is_external" or "members"."external_expires_on" is null);--> statement-breakpoint
-- 外部の人は社員ではないので、社員台帳（hr_people）にひも付けなくてよい（members_have_person の対象から外す。社員の決まりは 0039 のまま）
CREATE OR REPLACE FUNCTION "members_have_person_check"() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF EXISTS (SELECT 1 FROM "members" m WHERE m."id" = mid AND m."archived_at" IS NULL AND NOT m."is_external")
     AND NOT EXISTS (SELECT 1 FROM "hr_people" p WHERE p."member_id" = mid) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'members_have_person',
      MESSAGE = format('職制ハブのメンバー（id %s）にひも付いた社員がいません', mid);
  END IF;
  RETURN NULL;
END
$$;
