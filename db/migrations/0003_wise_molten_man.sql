CREATE TABLE "table_sorts" (
	"table_key" text PRIMARY KEY NOT NULL,
	"column_key" text NOT NULL,
	"dir" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "table_sorts_dir" CHECK ("table_sorts"."dir" in ('asc', 'desc'))
);
