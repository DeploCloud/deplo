import type { DatabaseType } from "../types/database";
import { isOfficialEngineImage } from "./images";

interface EngineVersion {
  major: number;
  /** Null when the tag leaves it open, like `mysql:8`. */
  minor: number | null;
}

/** The engine version an image's tag names; null when it names none (`latest`, somebody's own image). */
export function engineVersionOf(
  type: DatabaseType,
  image: string,
): EngineVersion | null {
  const ref = image.trim().split("@")[0];
  const colon = ref.lastIndexOf(":");
  if (colon <= ref.lastIndexOf("/")) return null;
  const tag = ref.slice(colon + 1);
  const m = isOfficialEngineImage(type, ref)
    ? /^(\d+)(?:\.(\d+))?/.exec(tag)
    : // timescaledb:2.17-pg16, pgvector:pg17
      type === "postgres"
      ? /(?:^|[-_.])pg(\d+)/.exec(tag)
      : null;
  if (!m) return null;
  return { major: Number(m[1]), minor: m[2] ? Number(m[2]) : null };
}

export const versionLabel = (v: EngineVersion): string =>
  v.minor === null ? String(v.major) : `${v.major}.${v.minor}`;

/**
 * Whether the engine at `to` starts on the files `from` wrote: "never", or the version to stop at first.
 * Null when it does.
 */
export function versionBlocked(
  type: DatabaseType,
  from: EngineVersion,
  to: EngineVersion,
): "never" | { via: string } | null {
  const minors =
    from.minor === null || to.minor === null ? 0 : to.minor - from.minor;
  const step = to.major - from.major || minors;
  if (type === "postgres")
    // Before 10, the second number was part of the major.
    return to.major !== from.major || (to.major < 10 && minors !== 0)
      ? "never"
      : null;
  if (step < 0) return "never";
  if (type === "mongodb" && to.major > from.major + 1)
    return { via: String(from.major + 1) };
  if (type === "mysql") {
    if (from.major === 5 && (to.major > 8 || (to.major === 8 && to.minor)))
      return { via: "8.0" };
    // MySQL takes the next major only from the last LTS of the one before.
    if (from.major === 8 && to.major > 8 && (from.minor ?? 4) < 4)
      return { via: "8.4" };
  }
  return null;
}
