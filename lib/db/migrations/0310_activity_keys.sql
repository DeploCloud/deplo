CREATE TABLE "activity_params" (
	"activity_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "activity_params_activity_id_name_pk" PRIMARY KEY("activity_id","name")
);
--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "message_key" text;--> statement-breakpoint
ALTER TABLE "activity_params" ADD CONSTRAINT "activity_params_activity_id_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE cascade ON UPDATE no action;