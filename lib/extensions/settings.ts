import "server-only";

// The settings an extension's manifest asks a person for (architecture §9): written by lib/data only, read here for the worker.
import type { Manifest } from "@deplocloud/sdk/manifest";
import { asc, eq } from "drizzle-orm";

import { tryDecryptSecret } from "../crypto";
import { getDb } from "../db/client";
import {
  extensionDestinations,
  extensionSettings,
} from "../db/schema/control-plane/extensions";

export interface StoredSetting {
  value: string;
  allowPrivate: boolean;
}

/** The set ones among those the manifest declares, by name; one stored under another type, or that no longer opens, counts as empty. */
export async function storedSettings(
  slug: string,
  declared: Manifest["settings"] = {},
): Promise<Map<string, StoredSetting>> {
  const out = new Map<string, StoredSetting>();
  if (!Object.keys(declared).length) return out;
  const rows = await getDb()
    .select()
    .from(extensionSettings)
    .where(eq(extensionSettings.slug, slug));
  for (const r of rows) {
    const value = tryDecryptSecret(r.valueEnc);
    if (
      value.ok &&
      Object.hasOwn(declared, r.name) &&
      declared[r.name].type === r.type
    )
      out.set(r.name, { value: value.value, allowPrivate: r.allowPrivate });
  }
  return out;
}

/** Whether the manifest sends requests to this setting's address. */
export const isDestinationSetting = (
  m: Partial<Manifest>,
  name: string,
): boolean =>
  m.permissions?.includes(`net.fetch.configurable: ${name}`) ?? false;

/** The origins approved for an extension, oldest first: written by lib/data only. */
export const approvedDestinations = (slug: string) =>
  getDb()
    .select({
      origin: extensionDestinations.origin,
      private: extensionDestinations.allowPrivate,
      approvedAt: extensionDestinations.approvedAt,
    })
    .from(extensionDestinations)
    .where(eq(extensionDestinations.slug, slug))
    .orderBy(
      asc(extensionDestinations.approvedAt),
      asc(extensionDestinations.origin),
    );
