-- Nothing reads it since 0055, but 0.9.2 selects it: a failed update to 1.0 goes back to 0.9.2 on this
-- database. The first release after 1.0.0 drops it (schema.test.ts asks for it).
ALTER TABLE "users" ALTER COLUMN "token_version" SET DEFAULT 0;
