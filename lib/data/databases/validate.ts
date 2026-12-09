import "server-only";

import { deploImageClaim } from "../../deploy/deplo-image";
import type { DatabaseType } from "../../types/database";
import { userError } from "../../i18n/user-error";

export const DEFAULT_PORTS: Record<DatabaseType, number> = {
  postgres: 5432,
  mysql: 3306,
  mariadb: 3306,
  mongodb: 27017,
  redis: 6379,
  clickhouse: 8123,
};

export function defaultUserFor(type: DatabaseType): string {
  return type === "redis" ? "default" : "app";
}

const DB_NAME_MAX = 60;

export function cleanDatabaseName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw userError("databases.name.required");
  if (trimmed.length > DB_NAME_MAX)
    throw userError("databases.name.tooLong", { max: DB_NAME_MAX });
  return trimmed;
}

export function databaseSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!/[a-z0-9]/.test(slug)) throw userError("databases.name.noAlphanumeric");
  return slug;
}

export function isDuplicateNameError(e: unknown): boolean {
  return String((e as { message?: string })?.message ?? e).includes(
    "databases_team_name_uq",
  );
}

export function sanitizeDbIdentifier(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_");
  if (!cleaned || /^[0-9]/.test(cleaned)) return null;
  return cleaned.slice(0, 63);
}

export function assertPasswordSafe(password: string): void {
  if (/[$\s\u0000-\u001f\u007f]/.test(password))
    throw userError("databases.password.unsafe");
}

export function isValidImageRef(ref: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._\-/:@]*$/.test(ref);
}

export function assertCustomImage(ref: string): void {
  if (!isValidImageRef(ref)) throw userError("databases.customImageInvalid");
  const claim = deploImageClaim(ref);
  if (claim)
    throw userError(
      claim === "deplo"
        ? "databases.image.deploNamespace"
        : "databases.image.deploVariable",
      { image: ref },
    );
}
