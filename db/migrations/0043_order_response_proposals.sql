-- 社内の依頼（オーダー）の返事と、プロジェクトの提案（docs/spec.md §2・§3）。
-- tasks：received_at（受けた日）・returned_at と return_note（相談中）・order_sent_at（返事待ちになった日）。今あるオーダーは受けた扱いにする。
-- project_proposals：メンバーが職制に出すプロジェクトの提案。始めると project_id にできたプロジェクトが入る（プロジェクトを消すと空になる）。
CREATE TYPE "public"."proposal_status" AS ENUM('pending', 'approved', 'declined', 'withdrawn');--> statement-breakpoint
CREATE TABLE "project_proposals" (
	"id" serial PRIMARY KEY NOT NULL,
	"shokusei_id" integer NOT NULL,
	"company_id" integer,
	"brand_id" integer,
	"name" text NOT NULL,
	"icon" text,
	"kgi" text,
	"budget_hours" numeric(7, 1),
	"reason" text NOT NULL,
	"proposed_by" integer NOT NULL,
	"status" "proposal_status" DEFAULT 'pending' NOT NULL,
	"decided_by" integer,
	"decided_at" date,
	"decline_reason" text,
	"project_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_proposals_budget_hours_nonneg" CHECK ("project_proposals"."budget_hours" is null or "project_proposals"."budget_hours" >= 0),
	CONSTRAINT "project_proposals_declined_reason" CHECK ("project_proposals"."status" <> 'declined' or ("project_proposals"."decline_reason" is not null and length(trim("project_proposals"."decline_reason")) > 0)),
	CONSTRAINT "project_proposals_decided" CHECK ("project_proposals"."status" in ('pending', 'withdrawn') or ("project_proposals"."decided_by" is not null and "project_proposals"."decided_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "received_at" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "returned_at" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "return_note" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "order_sent_at" date;--> statement-breakpoint
-- 今あるオーダーはもう動いているので「受けた」にする（急に返事待ちにしない）。頼んだ日は作った日（日本時間）。
UPDATE "tasks" SET "received_at" = ("created_at" AT TIME ZONE 'Asia/Tokyo')::date, "order_sent_at" = ("created_at" AT TIME ZONE 'Asia/Tokyo')::date WHERE "receiver_shokusei_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_proposed_by_members_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_decided_by_members_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_proposals_shokusei_idx" ON "project_proposals" USING btree ("shokusei_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_return_note" CHECK ("tasks"."returned_at" is null or ("tasks"."return_note" is not null and length(trim("tasks"."return_note")) > 0));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_received_or_returned" CHECK ("tasks"."received_at" is null or "tasks"."returned_at" is null);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_accepted_received" CHECK ("tasks"."accepted_at" is null or "tasks"."received_at" is not null);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_order_sent" CHECK (("tasks"."receiver_shokusei_id" is null) = ("tasks"."order_sent_at" is null));