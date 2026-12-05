CREATE TABLE "github_cache" (
	"url" text PRIMARY KEY NOT NULL,
	"status" integer NOT NULL,
	"body" text NOT NULL,
	"etag" text,
	"fetched_at" timestamp with time zone NOT NULL,
	"read_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "github_limits" (
	"bucket" text PRIMARY KEY NOT NULL,
	"quota" integer,
	"remaining" integer,
	"reset_at" timestamp with time zone,
	"blocked_until" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "github_cache_read_at_idx" ON "github_cache" USING btree ("read_at");