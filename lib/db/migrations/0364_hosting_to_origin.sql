-- The extension for hosting providers is called Origin everywhere: a Deplo installed for it keeps its data,
-- settings, permissions and history under the new name. Its installation keeps its id, so its files and keys stay.
DO $$
DECLARE c record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "instance_settings" WHERE "profile" = 'hosting') THEN
    RETURN;
  END IF;

  IF to_regnamespace('ext_hosting') IS NOT NULL THEN
    ALTER SCHEMA "ext_hosting" RENAME TO "ext_origin";
  END IF;

  -- The code on disk still asks by the old names: under this ceiling Deplo stops it and brings the new one at once.
  UPDATE "extension_installations" SET
    "slug" = 'origin',
    "manifest" = jsonb_set(
      replace(replace("manifest"::text, '"ext.hosting.', '"ext.origin.'), '"hosting.settings.write"', '"origin.settings.write"')::jsonb
        || '{"slug": "origin", "profile": "origin"}',
      '{compat,deploMax}', '"1.0.0"')
    WHERE "slug" = 'hosting';
  UPDATE "extension_settings" SET "slug" = 'origin' WHERE "slug" = 'hosting';
  UPDATE "extension_destinations" SET "slug" = 'origin' WHERE "slug" = 'hosting';
  UPDATE "extension_decisions" SET "action" = 'origin.settings.write' WHERE "action" = 'hosting.settings.write';

  -- Every permission of its own, wherever one is held.
  FOR c IN
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND (column_name IN ('capability', 'user_permission')
      OR (table_name = 'extension_user_grants' AND column_name = 'permission'))
  LOOP
    EXECUTE format('UPDATE %I SET %I = ''ext.origin.'' || substr(%2$I, 13) WHERE %2$I LIKE ''ext.hosting.%%''', c.table_name, c.column_name);
  END LOOP;

  -- Who acted: the slug beside a person, or alone.
  FOR c IN
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name LIKE '%\_extension' AND data_type = 'text'
  LOOP
    EXECUTE format('UPDATE %I SET %I = ''origin'' WHERE %2$I = ''hosting''', c.table_name, c.column_name);
  END LOOP;
  UPDATE "activities" SET "actor" = 'origin' WHERE "actor" = 'hosting' AND "actor_extension" = 'origin';
  UPDATE "ip_assignments" SET
    "assigned_by" = regexp_replace("assigned_by", '(^|via )hosting$', '\1origin'),
    "released_by" = regexp_replace("released_by", '(^|via )hosting$', '\1origin')
    WHERE "assigned_by" ~ '(^|via )hosting$' OR "released_by" ~ '(^|via )hosting$';

  UPDATE "instance_settings" SET "profile" = 'origin' WHERE "profile" = 'hosting';
END $$;
