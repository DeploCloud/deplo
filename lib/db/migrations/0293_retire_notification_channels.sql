-- A Mattermost incoming webhook takes the Slack message, so it carries on as one.
UPDATE "notification_channels" SET "kind" = 'slack' WHERE "kind" = 'mattermost';
--> statement-breakpoint
INSERT INTO "activities" ("id", "team_id", "type", "message", "actor", "created_at")
SELECT 'act_' || substr(md5('0293:' || c."id"), 1, 16), c."team_id", 'integration',
  'The ' || CASE c."kind" WHEN 'ntfy' THEN 'ntfy' WHEN 'lark' THEN 'Lark' WHEN 'gotify' THEN 'Gotify' ELSE 'Pushover' END
    || ' alert channel' || CASE WHEN c."name" <> '' THEN ' "' || c."name" || '"' ELSE '' END
    || ' was removed: Deplo no longer sends to it. Add an email, Slack, Discord, Telegram, Microsoft Teams or webhook channel to keep getting these alerts.',
  'Deplo', now()
FROM "notification_channels" c
WHERE c."kind" IN ('lark', 'gotify', 'pushover', 'ntfy');
--> statement-breakpoint
DELETE FROM "notification_channels" WHERE "kind" IN ('lark', 'gotify', 'pushover', 'ntfy');
