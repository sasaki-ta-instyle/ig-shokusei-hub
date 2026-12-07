ALTER TABLE "members" ADD COLUMN "calendar_feed_token" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "google_refresh_token" text;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_calendar_feed_token_unique" UNIQUE("calendar_feed_token");