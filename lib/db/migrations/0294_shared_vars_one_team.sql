-- A shared variable belongs to one team (ADR-0051). One that reached past its team becomes a copy in each team it reached, linked to the same Apps.
CREATE TEMP TABLE "retired_shared_vars" AS
SELECT v."id", v."team_id", v."auto_inject" FROM "shared_env_vars" v
WHERE v."team_id" IS NULL
   OR v."auto_inject"
   OR EXISTS (
     SELECT 1 FROM "shared_env_var_teams" t
     WHERE t."var_id" = v."id" AND t."team_id" <> v."team_id"
   );
--> statement-breakpoint
CREATE TEMP TABLE "shared_var_copies" AS
SELECT r."id" AS "var_id", x."team_id", r."auto_inject",
  CASE WHEN x."team_id" = r."team_id" THEN r."id"
    ELSE 'svar_' || substr(md5(r."id" || ':' || x."team_id"), 1, 16) END AS "copy_id",
  EXISTS (
    SELECT 1 FROM "shared_env_var_teams" t
    WHERE t."var_id" = r."id" AND t."team_id" = x."team_id"
  ) AS "team_wide"
FROM "retired_shared_vars" r
JOIN (
  SELECT "id" AS "var_id", "team_id" FROM "shared_env_vars" WHERE "team_id" IS NOT NULL
  UNION
  SELECT "var_id", "team_id" FROM "shared_env_var_teams"
) x ON x."var_id" = r."id";
--> statement-breakpoint
INSERT INTO "shared_env_vars" ("id", "team_id", "key", "value_enc", "type", "note", "auto_inject", "created_by_user_id", "updated_by_user_id", "created_at", "updated_at")
SELECT c."copy_id", c."team_id", v."key", v."value_enc", v."type", v."note", false, v."created_by_user_id", v."updated_by_user_id", v."created_at", v."updated_at"
FROM "shared_var_copies" c JOIN "shared_env_vars" v ON v."id" = c."var_id"
WHERE c."copy_id" <> c."var_id";
--> statement-breakpoint
INSERT INTO "shared_env_var_targets" ("var_id", "target")
SELECT c."copy_id", t."target"
FROM "shared_var_copies" c JOIN "shared_env_var_targets" t ON t."var_id" = c."var_id"
WHERE c."copy_id" <> c."var_id";
--> statement-breakpoint
INSERT INTO "shared_env_var_teams" ("var_id", "team_id")
SELECT "copy_id", "team_id" FROM "shared_var_copies"
WHERE "copy_id" <> "var_id" AND "team_wide";
--> statement-breakpoint
INSERT INTO "shared_env_var_environments" ("var_id", "environment_id")
SELECT c."copy_id", e."environment_id"
FROM "shared_var_copies" c
JOIN "shared_env_var_environments" e ON e."var_id" = c."var_id"
JOIN "environments" en ON en."id" = e."environment_id"
JOIN "projects" p ON p."id" = en."project_id"
WHERE c."copy_id" <> c."var_id" AND p."team_id" = c."team_id";
--> statement-breakpoint
INSERT INTO "shared_env_var_projects" ("var_id", "project_id")
SELECT c."copy_id", sp."project_id"
FROM "shared_var_copies" c
JOIN "shared_env_var_projects" sp ON sp."var_id" = c."var_id"
JOIN "projects" p ON p."id" = sp."project_id"
WHERE c."copy_id" <> c."var_id" AND p."team_id" = c."team_id";
--> statement-breakpoint
-- An auto-injected value sat under the App's own and linked ones, so it is linked only where nothing else set that name.
INSERT INTO "shared_env_var_apps" ("var_id", "app_id")
SELECT DISTINCT c."copy_id", a."id"
FROM "shared_var_copies" c
JOIN "shared_env_vars" v ON v."id" = c."var_id"
JOIN "apps" a ON a."team_id" = c."team_id"
WHERE EXISTS (
    SELECT 1 FROM "shared_env_var_apps" l
    WHERE l."var_id" = c."var_id" AND l."app_id" = a."id"
  )
  OR (
    c."auto_inject" AND c."team_wide"
    AND NOT EXISTS (
      SELECT 1 FROM "env_vars" e WHERE e."app_id" = a."id" AND e."key" = v."key"
    )
    AND NOT EXISTS (
      SELECT 1 FROM "shared_env_var_apps" l
      JOIN "shared_env_vars" o ON o."id" = l."var_id"
      WHERE l."app_id" = a."id" AND o."key" = v."key" AND o."id" <> c."var_id"
    )
  )
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "activities" ("id", "team_id", "type", "message", "actor", "created_at")
SELECT 'act_' || substr(md5('0294:in:' || c."team_id"), 1, 16), c."team_id", 'env',
  'Shared variables from outside this team are now its own copies, linked to the same Apps: '
    || string_agg(DISTINCT v."key", ', ' ORDER BY v."key") || '.',
  'Deplo', now()
FROM "shared_var_copies" c JOIN "shared_env_vars" v ON v."id" = c."var_id"
WHERE c."copy_id" <> c."var_id"
GROUP BY c."team_id";
--> statement-breakpoint
INSERT INTO "activities" ("id", "team_id", "type", "message", "actor", "created_at")
SELECT 'act_' || substr(md5('0294:own:' || r."team_id"), 1, 16), r."team_id", 'env',
  'Shared variables now reach only this team, linked to each App that used them: '
    || string_agg(DISTINCT v."key", ', ' ORDER BY v."key") || '.',
  'Deplo', now()
FROM "retired_shared_vars" r JOIN "shared_env_vars" v ON v."id" = r."id"
WHERE r."team_id" IS NOT NULL
GROUP BY r."team_id";
--> statement-breakpoint
DELETE FROM "shared_env_var_apps" l
USING "retired_shared_vars" r, "apps" a
WHERE l."var_id" = r."id" AND a."id" = l."app_id" AND a."team_id" IS DISTINCT FROM r."team_id";
--> statement-breakpoint
DELETE FROM "shared_env_var_teams" t
USING "retired_shared_vars" r
WHERE t."var_id" = r."id" AND t."team_id" IS DISTINCT FROM r."team_id";
--> statement-breakpoint
DELETE FROM "shared_env_var_environments" e
USING "retired_shared_vars" r, "environments" en, "projects" p
WHERE e."var_id" = r."id" AND en."id" = e."environment_id" AND p."id" = en."project_id"
  AND p."team_id" IS DISTINCT FROM r."team_id";
--> statement-breakpoint
DELETE FROM "shared_env_var_projects" sp
USING "retired_shared_vars" r, "projects" p
WHERE sp."var_id" = r."id" AND p."id" = sp."project_id" AND p."team_id" IS DISTINCT FROM r."team_id";
--> statement-breakpoint
UPDATE "shared_env_vars" SET "auto_inject" = false
WHERE "id" IN (SELECT "id" FROM "retired_shared_vars");
--> statement-breakpoint
DELETE FROM "shared_env_vars" WHERE "team_id" IS NULL;
--> statement-breakpoint
DROP TABLE "shared_var_copies";
--> statement-breakpoint
DROP TABLE "retired_shared_vars";
