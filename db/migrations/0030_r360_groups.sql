-- 360度評価の組を管理者が組む形にする（上長ラインの三人組から切り離す）。期の写しは割り当てのある人だけを持つ。
CREATE TABLE "r360_group_members" (
	"member_id" integer PRIMARY KEY NOT NULL,
	"group_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "r360_groups" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "r360_cycle_people" DROP CONSTRAINT "r360_cycle_people_lead_member_id_members_id_fk";
--> statement-breakpoint
ALTER TABLE "r360_group_members" ADD CONSTRAINT "r360_group_members_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r360_group_members" ADD CONSTRAINT "r360_group_members_group_id_r360_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."r360_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "r360_group_members_group_idx" ON "r360_group_members" USING btree ("group_id");--> statement-breakpoint
ALTER TABLE "r360_cycle_people" DROP COLUMN "lead_member_id";--> statement-breakpoint
ALTER TABLE "r360_cycle_people" DROP COLUMN "in_trio";