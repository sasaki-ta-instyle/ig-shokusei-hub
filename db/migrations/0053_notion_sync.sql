CREATE TYPE "public"."notion_kind" AS ENUM('project', 'task');--> statement-breakpoint
CREATE TABLE "notion_databases" (
	"shokusei_id" integer NOT NULL,
	"kind" "notion_kind" NOT NULL,
	"parent_page_id" text NOT NULL,
	"database_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notion_databases_shokusei_id_kind_pk" PRIMARY KEY("shokusei_id","kind")
);
--> statement-breakpoint
CREATE TABLE "notion_rows" (
	"kind" "notion_kind" NOT NULL,
	"local_id" integer NOT NULL,
	"shokusei_id" integer NOT NULL,
	"page_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notion_rows_kind_local_id_pk" PRIMARY KEY("kind","local_id")
);
--> statement-breakpoint
ALTER TABLE "shokusei" ADD COLUMN "notion_sync" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notion_databases" ADD CONSTRAINT "notion_databases_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notion_rows" ADD CONSTRAINT "notion_rows_shokusei_id_shokusei_id_fk" FOREIGN KEY ("shokusei_id") REFERENCES "public"."shokusei"("id") ON DELETE cascade ON UPDATE no action;