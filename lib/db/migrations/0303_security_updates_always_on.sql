-- Security updates can no longer be turned off: an instance that did gets them back.
UPDATE "instance_settings" SET "security_updates_enabled" = true;
