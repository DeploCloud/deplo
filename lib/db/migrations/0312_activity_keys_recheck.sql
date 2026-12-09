-- The first backfill read any sentence as "Started {app}": unkey entries naming no App or database the team has.
WITH wrong AS (
  SELECT DISTINCT p.activity_id AS id
  FROM activity_params p
  JOIN activities a ON a.id = p.activity_id
  WHERE a.app_id IS NULL AND a.database_id IS NULL AND (
    (p.name = 'app' AND NOT EXISTS (SELECT 1 FROM apps x WHERE x.team_id = a.team_id AND x.name = p.value))
    OR (p.name = 'database' AND NOT EXISTS (SELECT 1 FROM databases x WHERE x.team_id = a.team_id AND x.name = p.value))
  )
), cleared AS (
  DELETE FROM activity_params WHERE activity_id IN (SELECT id FROM wrong)
)
UPDATE activities SET message_key = NULL WHERE id IN (SELECT id FROM wrong);
--> statement-breakpoint
UPDATE instance_settings SET activity_keys_catalog = NULL;
