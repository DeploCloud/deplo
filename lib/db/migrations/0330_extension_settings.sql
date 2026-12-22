CREATE TABLE "extension_settings" (
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"value_enc" text NOT NULL,
	"allow_private" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "extension_settings_slug_name_pk" PRIMARY KEY("slug","name"),
	CONSTRAINT "extension_settings_type_check" CHECK ("extension_settings"."type" IN ('string', 'secret', 'url'))
);
