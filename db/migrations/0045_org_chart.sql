-- 組織図（docs/spec.md「組織図」）：スプレッドシート「組織図」の写し。読み取り専用で、管理者が「読み直す」を押したときだけ入れ替える。
-- 1 行だけの表（id = 1）。読み込み元（スプレッドシート ID・タブの gid）と、読み込んだ組織図を jsonb で丸ごと持つ。
CREATE TABLE "org_chart" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"spreadsheet_id" text,
	"sheet_gid" integer,
	"sheet_title" text,
	"chart" jsonb,
	"synced_at" timestamp with time zone,
	"ok" boolean,
	"error" text,
	"last_ok_at" timestamp with time zone,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "org_chart_single_row" CHECK ("org_chart"."id" = 1)
);
