-- 既存のメールを小文字にそろえてから、lower(email) の一意インデックスを張る（Google ログインの照合と同じ形）
UPDATE "members" SET "email" = lower(trim("email")) WHERE "email" IS NOT NULL AND "email" <> lower(trim("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "members_email_lower_uq" ON "members" USING btree (lower("email"));