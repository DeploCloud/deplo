import { type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";
import { listTags } from "@/lib/registry/client";
import type { DatabaseType } from "@/lib/types/database";

const HUB_REPO: Record<DatabaseType, string> = {
  postgres: "postgres",
  mysql: "mysql",
  mariadb: "mariadb",
  mongodb: "mongo",
  redis: "redis",
  clickhouse: "clickhouse/clickhouse-server",
};

const FALLBACK: Record<DatabaseType, string[]> = {
  postgres: ["18", "17", "16", "15"],
  mysql: ["9.1", "8.4", "8.0"],
  mariadb: ["11", "10"],
  mongodb: ["8", "7", "6"],
  redis: ["8", "7"],
  clickhouse: ["25.8", "25.3", "24"],
};

const TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map<DatabaseType, { at: number; versions: string[] }>();

function isEngine(v: string | null): v is DatabaseType {
  return v != null && Object.hasOwn(HUB_REPO, v);
}

function isCleanVersion(tag: string): boolean {
  return /^\d+(\.\d+){0,2}$/.test(tag);
}

function compareDesc(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? -1) - (pa[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

async function versionsFor(engine: DatabaseType): Promise<string[]> {
  const hit = cache.get(engine);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.versions;

  let live: string[] = [];
  try {
    const tags = await listTags(HUB_REPO[engine], 100);
    live = tags.map((t) => t.name).filter(isCleanVersion);
  } catch {}

  const merged = Array.from(new Set([...live, ...FALLBACK[engine]])).sort(
    compareDesc,
  );
  const versions = merged.slice(0, 40);
  // Only what the registry said is worth keeping: a moment offline must not hide new versions for hours.
  if (live.length > 0) cache.set(engine, { at: Date.now(), versions });
  return versions;
}

export const GET = withRequestLocale(async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const engine = request.nextUrl.searchParams.get("engine");
  if (!isEngine(engine)) return errorResponse("routes.unknownEngine", 400);

  const versions = await versionsFor(engine);
  return Response.json({
    versions: versions.map((v) => ({ value: v, label: v })),
  });
});
