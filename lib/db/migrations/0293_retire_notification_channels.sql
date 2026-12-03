DELETE FROM "notification_channels" WHERE "kind" IN ('lark', 'gotify', 'pushover', 'mattermost', 'ntfy');
