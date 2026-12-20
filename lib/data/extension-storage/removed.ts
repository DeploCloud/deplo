import "server-only";

import { SLUG } from "@deplocloud/sdk/manifest";
import { desc, sql } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import {
  executeOwn,
  judgeOrphanStorageDrop,
  judgeStorageDrop,
} from "../../extensions/judge";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import { resultRows } from "../deplo-move/rekey";
import { requireExperimentalFeature } from "../experimental-features/settings";
import {
  ident,
  isStorageSchema,
  slugOfSchema,
  STORAGE_PREFIX,
  storageSchema,
} from "./schema";

/** The data an uninstalled extension left behind: kept until an admin deletes it, found again on reinstall. */
export interface RemovedExtensionData {
  slug: string;
  name: string;
  bytes: number;
  removedAt: string | null;
}

async function requireExtensions(): Promise<void> {
  await requireInstanceAdmin();
  await requireExperimentalFeature("extensions");
}

/** Every extension schema in this database, with the bytes its tables take. */
export async function storageSizes(): Promise<
  { schema: string; bytes: number }[]
> {
  return resultRows<{ schema: string; bytes: string }>(
    await getDb().execute(sql`
      select n.nspname::text as schema,
        coalesce(sum(pg_total_relation_size(c.oid)) filter (where c.relkind = 'r'), 0)::text as bytes
      from pg_namespace n left join pg_class c on c.relnamespace = n.oid
      where n.nspname like ${`${STORAGE_PREFIX}%`}
      group by n.nspname order by n.nspname`),
  )
    .filter((r) => isStorageSchema(r.schema))
    .map((r) => ({ schema: r.schema, bytes: Number(r.bytes) }));
}

/** Drops an extension's schema for good, and says so in the Activity. */
export async function dropStorage(slug: string, name: string): Promise<void> {
  await getDb().execute(
    sql`drop schema ${ident(storageSchema(slug), "schema")} cascade`,
  );
  const user = await getCurrentUser();
  await recordActivity(
    "instance",
    activityText("instance.extensionDataDeleted", { name }),
    user?.name ?? "",
  );
}

// The slug's last installation: the decision log's run opens on it (architecture §8).
type Removed = RemovedExtensionData & { installationId: string | null };

async function removedData(): Promise<Removed[]> {
  const schemas = await storageSizes();
  // Newest first: the first row of a slug is its live installation, or its last removed one.
  const installs = await getDb()
    .select({
      id: extensionInstallations.id,
      slug: extensionInstallations.slug,
      status: extensionInstallations.status,
      manifest: extensionInstallations.manifest,
      removedAt: extensionInstallations.removedAt,
    })
    .from(extensionInstallations)
    .orderBy(desc(extensionInstallations.installedAt));
  const out: Removed[] = [];
  for (const { schema, bytes } of schemas) {
    const slug = slugOfSchema(schema);
    const last = installs.find((i) => i.slug === slug);
    if (last && last.status !== "removed") continue;
    const name = (last?.manifest as { name?: string } | undefined)?.name;
    out.push({
      slug,
      name: name || slug,
      bytes,
      removedAt: last?.removedAt ?? null,
      installationId: last?.id ?? null,
    });
  }
  return out;
}

/** Every extension schema with no installation behind it, with the space it takes. */
export async function listRemovedExtensionData(): Promise<
  RemovedExtensionData[]
> {
  await requireExtensions();
  return removedData();
}

/** Deletes the data an uninstalled extension left behind, for good. */
export async function deleteRemovedExtensionData(slug: string): Promise<void> {
  await requireExtensions();
  const found = SLUG.test(slug)
    ? (await removedData()).find((d) => d.slug === slug)
    : undefined;
  if (!found) throw userError("instance.extensions.dataNotFound");
  // With no installation on record, the decision gets an instance run of its own.
  const decision = found.installationId
    ? await judgeStorageDrop(found.installationId, storageSchema(slug))
    : await judgeOrphanStorageDrop(slug, storageSchema(slug));
  await executeOwn(decision, (s) => dropStorage(s, found.name));
}
