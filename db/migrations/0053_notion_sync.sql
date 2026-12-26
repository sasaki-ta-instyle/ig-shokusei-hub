CREATE TYPE "public"."notion_kind" AS ENUM('project', 'task');--> statement-breakpoint
CREATE TABLE "notion_databases" (
	"kind" "notion_kind" PRIMARY KEY NOT NULL,
	"parent_page_id" text NOT NULL,
	"database_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notion_rows" (
	"kind" "notion_kind" NOT NULL,
	"local_id" integer NOT NULL,
	"page_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notion_rows_kind_local_id_pk" PRIMARY KEY("kind","local_id")
);
