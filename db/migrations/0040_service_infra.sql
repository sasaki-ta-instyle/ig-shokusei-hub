-- 入退社のサービスと職制ハブのつながり（docs/onoff.md「入社の既定と作るアカウント」）。
-- hr_services.default_on_join：入社のときに最初から選ぶ。hr_service_infra：インフラの名前 → サービス（名前ごとに 1 つ）。
-- hr_service_shokusei：主な職制がこの職制の人は入社のときに最初から選ぶ。hr_cases.shokusei_id：入社する人の職制（職制ハブにいない人の既定用）。
CREATE TABLE "hr_service_infra" (
	"infra_name" text PRIMARY KEY NOT NULL,
	"service_id" integer NOT NULL,
	CONSTRAINT "hr_service_infra_name_trimmed" CHECK ("hr_service_infra"."infra_name" <> '' and "hr_service_infra"."infra_name" = btrim("hr_service_infra"."infra_name"))
);
--> statement-breakpoint
CREATE TABLE "hr_service_shokusei" (
	"service_id" integer NOT NULL,
	"shokusei_id" integer NOT NULL,
	CONSTRAINT "hr_service_shokusei_service_id_shokusei_id_pk" PRIMARY KEY("service_id","shokusei_id")
);
--> statement-breakpoint
ALTER TABLE "hr_cases" ADD COLUMN "shokusei_id" integer;--> statement-breakpoint
ALTER TABLE "hr_services" ADD COLUMN "default_on_join" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_service_infra" ADD CONSTRAINT "hr_service_infra_service_id_hr_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."hr_services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_service_shokusei" ADD CONSTRAINT "hr_service_shokusei_service_id_hr_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."hr_services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_service_shokusei" ADD CONSTRAINT "hr_service_shokusei_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hr_service_infra_service_idx" ON "hr_service_infra" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "hr_service_shokusei_shokusei_idx" ON "hr_service_shokusei" USING btree ("shokusei_id");--> statement-breakpoint
ALTER TABLE "hr_cases" ADD CONSTRAINT "hr_cases_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE set null ON UPDATE no action;