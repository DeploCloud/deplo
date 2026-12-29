CREATE TABLE "extension_destinations" (
	"slug" text NOT NULL,
	"origin" text NOT NULL,
	"allow_private" boolean DEFAULT false NOT NULL,
	"approved_by" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "extension_destinations_slug_origin_pk" PRIMARY KEY("slug","origin")
);
