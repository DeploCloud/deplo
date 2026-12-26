-- Routes added since 0152 took names a team could already have: its pages no longer open.
DO $$
DECLARE t record; n int;
BEGIN
  FOR t IN SELECT "id", "slug" FROM "teams" WHERE "slug" IN (
    '_next', 'activate', 'activity', 'api', 'app-store', 'apps', 'deployments', 'engines',
    'extensions', 'install', 'install-agent', 'login', 'logs', 'members', 'migrations', 'monitoring',
    'moving', 'new', 'oauth', 'projects', 'register', 'servers', 'settings', 'setup',
    'signup', 'storage', 'takeover', 'templates', 'uninstall', 'variables', 'welcome'
  ) LOOP
    n := 2;
    WHILE EXISTS (SELECT 1 FROM "teams" WHERE "slug" = t."slug" || '-' || n) LOOP n := n + 1; END LOOP;
    UPDATE "teams" SET "slug" = t."slug" || '-' || n WHERE "id" = t."id";
  END LOOP;
END $$;
