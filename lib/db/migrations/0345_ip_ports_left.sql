CREATE TABLE "ip_ports_left" (
	"assignment_id" text NOT NULL,
	"kind" text NOT NULL,
	"workload_id" text NOT NULL,
	CONSTRAINT "ip_ports_left_assignment_id_kind_workload_id_pk" PRIMARY KEY("assignment_id","kind","workload_id"),
	CONSTRAINT "ip_ports_left_kind_check" CHECK ("ip_ports_left"."kind" IN ('app', 'database'))
);
--> statement-breakpoint
ALTER TABLE "ip_ports_left" ADD CONSTRAINT "ip_ports_left_assignment_id_ip_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."ip_assignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ip_ports_left_workload_idx" ON "ip_ports_left" USING btree ("kind","workload_id");--> statement-breakpoint
INSERT INTO "ip_ports_left" ("assignment_id", "kind", "workload_id")
SELECT "id", 'app', jsonb_array_elements_text("ports_left_on" -> 'apps') FROM "ip_assignments" WHERE "ports_left_on" IS NOT NULL
UNION
SELECT "id", 'database', jsonb_array_elements_text("ports_left_on" -> 'databases') FROM "ip_assignments" WHERE "ports_left_on" IS NOT NULL;--> statement-breakpoint
-- An address given twice stays with who had it first, or the unique index below would stop the boot.
WITH "closed" AS (
	UPDATE "ip_assignments" a SET "released_at" = now(), "released_by" = 'Deplo'
	WHERE a."released_at" IS NULL AND EXISTS (
		SELECT 1 FROM "ip_assignments" b
		WHERE b."server_id" = a."server_id" AND b."address" = a."address" AND b."released_at" IS NULL
			AND (b."assigned_at", b."id") < (a."assigned_at", a."id"))
	RETURNING a."id", a."server_id", a."team_id", a."app_id"
)
INSERT INTO "ip_ports_left" ("assignment_id", "kind", "workload_id")
SELECT c."id", 'app', p."id" FROM "closed" c JOIN "apps" p
	ON p."team_id" = c."team_id" AND p."server_id" = c."server_id" AND (c."app_id" IS NULL OR c."app_id" = p."id")
UNION ALL
SELECT c."id", 'database', d."id" FROM "closed" c JOIN "databases" d
	ON d."team_id" = c."team_id" AND d."server_id" = c."server_id" AND c."app_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ip_assignments_held_uq" ON "ip_assignments" USING btree ("server_id","address") WHERE "ip_assignments"."released_at" IS NULL;--> statement-breakpoint
ALTER TABLE "ip_assignments" DROP COLUMN "ports_left_on";