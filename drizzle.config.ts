import type { Config } from "drizzle-kit";

export default {
  schema: "./lib/db/schema.ts",
  out: "./lib/db/migrations",
  dialect: "postgresql",
  // Extensions' ext_* schemas are created at install, never by a migration: push must not touch them.
  schemaFilter: ["public"],
  dbCredentials: {
    url: process.env.DEPLO_DATABASE_URL || process.env.DATABASE_URL || "",
  },
} satisfies Config;
