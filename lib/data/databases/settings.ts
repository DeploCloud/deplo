import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { actorName } from "../../auth/current-user";
import { requireCapability, requireMountHostVolumes } from "../../membership";
import { recordActivity } from "../activity";
import { isValidLogoValue } from "../../apps/logo-shared";
import { shrinkLogo } from "../../apps/logo-shrink";
import {
  cleanResourceLimits,
  type ResourceLimitsInput,
} from "../apps/resources";
import { resourceLimitsToRow } from "../app-graph-rows/resource-limits";
import { publishDatabaseChanged } from "../../graphql/pubsub";
import {
  cleanDatabaseName,
  isDuplicateNameError,
  assertCustomImage,
} from "./validate";
import { loadDatabase, requireDatabase } from "./rows";
import { effectiveDatabaseImage } from "../../deploy/database-compose";
import {
  engineVersionOf,
  versionBlocked,
  versionLabel,
} from "../../databases/version-change";
import { readAgent } from "../../infra/agent-client/connect";
import type { Database } from "../../types/database";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export async function renameDatabase(id: string, name: string): Promise<void> {
  const { membership } = await requireCapability("configure_databases");
  const teamId = membership.teamId;
  const actor = await actorName();
  const clean = cleanDatabaseName(name);
  const cur = await requireDatabase(id, teamId);
  if (cur.name === clean) return;

  const taken = await getDb()
    .select({ id: databasesTable.id })
    .from(databasesTable)
    .where(
      and(eq(databasesTable.teamId, teamId), eq(databasesTable.name, clean)),
    )
    .limit(1);
  if (taken.length > 0) throw userError("databases.nameTaken", { name: clean });

  try {
    await getDb()
      .update(databasesTable)
      .set({ name: clean })
      .where(and(eq(databasesTable.id, id), eq(databasesTable.teamId, teamId)));
  } catch (e) {
    if (isDuplicateNameError(e))
      throw userError("databases.nameTaken", { name: clean });
    throw e;
  }
  publishDatabaseChanged(id);
  await recordActivity(
    "database",
    activityText("databases.renamed", { from: cur.name, database: clean }),
    actor,
    null,
    teamId,
    null,
    id,
  );
}

export async function updateDatabaseLogo(
  id: string,
  logo: string | null,
): Promise<void> {
  const { membership } = await requireCapability("configure_databases");
  const actor = await actorName();
  const given = logo?.trim() ? logo.trim() : null;
  if (given && !isValidLogoValue(given))
    throw userError("apps.logo.unsupported");
  const next = given ? await shrinkLogo(given) : null;

  const updated = await getDb()
    .update(databasesTable)
    .set({ logo: next })
    .where(
      and(
        eq(databasesTable.id, id),
        eq(databasesTable.teamId, membership.teamId),
        next === null
          ? sql`${databasesTable.logo} is not null`
          : sql`${databasesTable.logo} is distinct from ${next}`,
      ),
    )
    .returning({ id: databasesTable.id, name: databasesTable.name });
  if (updated.length === 0) {
    const exists = await loadDatabase(id, membership.teamId);
    if (!exists) throw userError("notFound");
    return;
  }
  publishDatabaseChanged(id);
  await recordActivity(
    "database",
    next
      ? activityText("databases.logo", { database: updated[0].name })
      : activityText("databases.logoRemoved", { database: updated[0].name }),
    actor,
    null,
    membership.teamId,
    null,
    id,
  );
}

export async function updateDatabaseResources(
  id: string,
  input: ResourceLimitsInput,
): Promise<void> {
  const { membership } = await requireCapability("configure_databases");
  const actor = await actorName();
  const cleaned = cleanResourceLimits(input);
  if (cleaned.oomScoreAdj != null && cleaned.oomScoreAdj < 0) {
    await requireMountHostVolumes();
  }
  const updated = await getDb()
    .update(databasesTable)
    .set(resourceLimitsToRow(cleaned))
    .where(
      and(
        eq(databasesTable.id, id),
        eq(databasesTable.teamId, membership.teamId),
      ),
    )
    .returning({ id: databasesTable.id, name: databasesTable.name });
  if (updated.length === 0) throw userError("notFound");
  publishDatabaseChanged(id);
  await recordActivity(
    "database",
    activityText("databases.resources", { database: updated[0].name }),
    actor,
    null,
    membership.teamId,
    null,
    id,
  );
}

export async function setDatabaseRestartLoopGuard(
  id: string,
  enabled: boolean,
): Promise<void> {
  const { membership } = await requireCapability("configure_databases");
  const actor = await actorName();
  const updated = await getDb()
    .update(databasesTable)
    .set({ restartLoopGuard: enabled })
    .where(
      and(
        eq(databasesTable.id, id),
        eq(databasesTable.teamId, membership.teamId),
      ),
    )
    .returning({ name: databasesTable.name });
  if (updated.length === 0) throw userError("notFound");
  publishDatabaseChanged(id);
  await recordActivity(
    "database",
    activityText(
      enabled ? "databases.restartLoopOn" : "databases.restartLoopOff",
      { database: updated[0].name },
    ),
    actor,
    null,
    membership.teamId,
    null,
    id,
  );
}

/** The saved image starts on the files the last one left: one that cannot open them only shows at the redeploy. */
async function assertVersionOpensData(
  cur: Database,
  patch: { version?: string; customImage?: string | null },
): Promise<void> {
  const saved = effectiveDatabaseImage(cur);
  const next = effectiveDatabaseImage({ ...cur, ...patch });
  // One that did not start has to be able to go back, and one never created has no files.
  if (next === saved || cur.status === "error") return;
  const to = engineVersionOf(cur.type, next);
  const from = engineVersionOf(cur.type, (await deployedImage(cur)) ?? saved);
  if (!to || !from) return;
  const blocked = versionBlocked(cur.type, from, to);
  if (!blocked) return;
  const params = { from: versionLabel(from), to: versionLabel(to) };
  throw blocked === "never"
    ? userError("databases.version.unreadable", params)
    : userError("databases.version.step", { ...params, via: blocked.via });
}

/** What it runs now: a version saved since and not redeployed has touched no file. */
async function deployedImage(db: Database): Promise<string | null> {
  try {
    const conn = await readAgent(db.serverId);
    try {
      const { yaml } = await conn.readStack(db.host);
      return /^\s+image:\s*(\S+)/m.exec(yaml)?.[1] ?? null;
    } finally {
      conn.close();
    }
  } catch {
    return null;
  }
}

export async function updateDatabaseImage(
  id: string,
  input: {
    customImage?: string | null;
    customCommand?: string | null;
    version?: string;
  },
): Promise<void> {
  const { membership } = await requireCapability("configure_databases");
  const actor = await actorName();

  const patch: Partial<typeof databasesTable.$inferInsert> = {};
  if (input.customImage !== undefined) {
    const img = input.customImage?.trim() || null;
    if (img) assertCustomImage(img);
    patch.customImage = img;
  }
  if (input.customCommand !== undefined) {
    const cmd = input.customCommand?.trim() || null;
    if (cmd && /[\r\n\t]/.test(cmd))
      throw userError("databases.customCommandMultiline");
    patch.customCommand = cmd;
  }
  if (input.version !== undefined) {
    const v = input.version.trim();
    if (!v || !/^[A-Za-z0-9._-]+$/.test(v))
      throw userError("databases.versionInvalid");
    patch.version = v;
  }
  if (Object.keys(patch).length === 0) return;
  await assertVersionOpensData(
    await requireDatabase(id, membership.teamId),
    patch,
  );

  const updated = await getDb()
    .update(databasesTable)
    .set(patch)
    .where(
      and(
        eq(databasesTable.id, id),
        eq(databasesTable.teamId, membership.teamId),
      ),
    )
    .returning({ id: databasesTable.id, name: databasesTable.name });
  if (updated.length === 0) throw userError("notFound");
  publishDatabaseChanged(id);
  await recordActivity(
    "database",
    activityText("databases.imageSettings", { database: updated[0].name }),
    actor,
    null,
    membership.teamId,
    null,
    id,
  );
}
