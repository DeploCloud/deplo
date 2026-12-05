CREATE TABLE "deplo_release_cache" (
	"tag" text PRIMARY KEY NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"published_at" timestamp with time zone,
	"body" text NOT NULL,
	"prerelease" boolean NOT NULL
);
