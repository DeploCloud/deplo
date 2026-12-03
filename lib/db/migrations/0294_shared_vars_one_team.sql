-- A shared variable belongs to one team (ADR-0051): one that reached other teams, or every team, goes.
CREATE TEMP TABLE "retired_shared_vars" AS
SELECT v."id", v."auto_inject" FROM "shared_env_vars" v
WHERE v."team_id" IS NULL
   OR v."auto_inject"
   OR EXISTS (
     SELECT 1 FROM "shared_env_var_teams" t
     WHERE t."var_id" = v."id" AND t."team_id" <> v."team_id"
   );
--> statement-breakpoint
UPDATE "apps" SET "pending_changes_at" = now()
WHERE "id" IN (
    SELECT a."app_id" FROM "shared_env_var_apps" a
    JOIN "retired_shared_vars" r ON r."id" = a."var_id"
  )
  OR "team_id" IN (
    SELECT t."team_id" FROM "shared_env_var_teams" t
    JOIN "retired_shared_vars" r ON r."id" = t."var_id"
    WHERE r."auto_inject"
  );
--> statement-breakpoint
DELETE FROM "shared_env_vars" WHERE "id" IN (SELECT "id" FROM "retired_shared_vars");
--> statement-breakpoint
DROP TABLE "retired_shared_vars";
