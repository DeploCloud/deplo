import "server-only";

import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { connectAgent } from "../../infra/agent-client/connect";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { getMetricsHistory } from "../../monitoring/history";
import { formatBytes } from "../backups/format-bytes";
import { loadAppGraph } from "../app-graph-load";
import { appOwnVolumeNames } from "../backups/project-descriptor";
import { recordActivity } from "../activity";
import { nowIso } from "../../ids";
import { withDeadline } from "../../utils";
import {
  activityText,
  translateActivity,
  type ActivityText,
} from "../../i18n/activity-text";
import { DEFAULT_LOCALE, type Locale } from "../../i18n/locales";

// A disk past 90% used, whatever filled it, is said on its server's row and page and once in Activity.
const DISK_FULL_PCT = 90;
/** Back under this, it is said again the next time it passes DISK_FULL_PCT. */
const DISK_CLEAR_PCT = 88;

interface Holder {
  name: string;
  bytes: number;
  teamId: string;
}

// The servers page waits on this, so a server agent slow to answer costs at most this.
let biggestDeadlineMs = 3_000;

export function __setBiggestDeadlineForTest(ms: number): void {
  biggestDeadlineMs = ms;
}

/** What takes a server's disk, biggest first: its Apps' volumes, asked over one connection. */
async function biggestOn(serverId: string): Promise<Holder[]> {
  const running = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(eq(appsTable.serverId, serverId));
  const apps = (
    await Promise.all(running.map(({ id }) => loadAppGraph(id)))
  ).flatMap((app) => {
    const names = app ? appOwnVolumeNames(app) : [];
    return app && names.length > 0 ? [{ app, names }] : [];
  });
  if (apps.length === 0) return [];
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(VOLUME_USAGE_CAPABILITY)) return [];
    const sized = await Promise.all(
      apps.map(async (a) => ({
        name: a.app.name,
        teamId: a.app.teamId,
        bytes: await conn.volumeSizes(a.names).then(
          (r) => r.bytes,
          () => 0,
        ),
      })),
    );
    return sized.filter((h) => h.bytes > 0).sort((a, b) => b.bytes - a.bytes);
  } finally {
    conn.close();
  }
}

/** The sentence a full disk shows: how full, and the three biggest things on it. */
export function diskFullText(
  server: string,
  pct: number,
  biggest: { name: string; bytes: number }[],
): ActivityText {
  const top = biggest
    .slice(0, 3)
    .map((h) => `${h.name} (${formatBytes(h.bytes)})`)
    .join(", ");
  return activityText("servers.diskFull", {
    server,
    pct: String(Math.floor(pct)),
    biggest: top || "none",
  });
}

/** The servers whose disk is past 90% used now, with their sentence; servers pages are for instance admins only. */
export async function diskWarnings(
  servers: { id: string; name: string }[],
  locale: Locale = DEFAULT_LOCALE,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await Promise.all(
    servers.map(async (s) => {
      const last = getMetricsHistory(s.id).at(-1);
      if (!last || Date.now() - last.ts > 120_000) return;
      if (!(last.diskPct > DISK_FULL_PCT)) return;
      const biggest = await withDeadline(
        biggestOn(s.id),
        biggestDeadlineMs,
      ).catch(() => []);
      const { key, params } = diskFullText(s.name, last.diskPct, biggest);
      out.set(s.id, translateActivity(locale, key, params));
    }),
  );
  return out;
}

/**
 * Activity says once that a server's disk passed 90%, in the team whose data takes the most of it and naming only
 * that team's; it is said again only after the disk went back under 88%.
 */
export async function noteDiskUse(
  serverId: string,
  serverName: string,
  pct: number,
): Promise<void> {
  const db = getDb();
  if (pct < DISK_CLEAR_PCT) {
    await db
      .update(serversTable)
      .set({ diskFullAt: null })
      .where(
        and(eq(serversTable.id, serverId), isNotNull(serversTable.diskFullAt)),
      );
    return;
  }
  if (!(pct > DISK_FULL_PCT)) return;
  const claimed = await db
    .update(serversTable)
    .set({ diskFullAt: nowIso() })
    .where(and(eq(serversTable.id, serverId), isNull(serversTable.diskFullAt)))
    .returning({ id: serversTable.id });
  if (claimed.length === 0) return;
  const biggest = await biggestOn(serverId).catch(() => []);
  const teamId = biggest[0]?.teamId ?? null;
  const text = diskFullText(
    serverName,
    pct,
    biggest.filter((h) => h.teamId === teamId),
  );
  await recordActivity("server", text, "system", null, teamId);
}
