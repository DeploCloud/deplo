-- Unread since 0055 and kept through 1.0.0 only so a failed update could go back to 0.9.2.
ALTER TABLE "users" DROP COLUMN IF EXISTS "token_version";
