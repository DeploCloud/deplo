import "server-only";

// Where an extension of the profile may send requests besides its manifest's hosts: approved by staff, one origin at a time.
import type { ApprovedDestination } from "@deplocloud/sdk/manifest";
import { and, eq, sql } from "drizzle-orm";

import { actorName } from "../../auth/current-user";
import { getDb } from "../../db/client";
import {
  extensionDestinations,
  extensionInstallations,
} from "../../db/schema/control-plane/extensions";
import { approvedDestinations } from "../../extensions/settings";
import { type ActivityKey, activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { storedInstanceAdmin } from "../../membership";
import { assertSafeOutboundUrl } from "../../outbound-url";
import { recordActivity } from "../activity";
import { requireInstanceBadge } from "../instance-actions/gate";

export const MAX_APPROVED_DESTINATIONS = 20;

function requireOwnBadge(slug: string): void {
  if (requireInstanceBadge("manage_integrations").slug !== slug)
    throw userError("access.instanceAdminOnly");
}

async function recordChange(
  key: Extract<ActivityKey, `instance.extensionDestination${string}`>,
  slug: string,
  origin: string,
): Promise<void> {
  const [row] = await getDb()
    .select({ manifest: extensionInstallations.manifest })
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.slug, slug),
        eq(extensionInstallations.status, "active"),
      ),
    );
  const name = (row?.manifest as { name?: string } | undefined)?.name ?? slug;
  await recordActivity(
    "instance",
    activityText(key, { name, origin }),
    await actorName(),
  );
}

export async function listDestinations(
  slug: string,
): Promise<ApprovedDestination[]> {
  requireOwnBadge(slug);
  return approvedDestinations(slug);
}

/** Approves one origin for the person who clicked. One already approved only follows `allowPrivate`, by the same rules. */
export async function approveDestination(
  slug: string,
  { origin, allowPrivate = false }: { origin: string; allowPrivate?: boolean },
  by: { userId: string },
): Promise<ApprovedDestination[]> {
  requireOwnBadge(slug);
  if (!URL.canParse(origin) || new URL(origin).origin !== origin)
    throw userError("domains.address.invalidUrl", { label: origin });
  const now = await approvedDestinations(slug);
  const known = now.find((d) => d.origin === origin);
  if (known?.private === allowPrivate) return now;
  if (allowPrivate && !(await storedInstanceAdmin(by.userId)))
    throw userError("access.instanceAdminOnly");
  if (!origin.startsWith("https://"))
    throw userError("domains.address.scheme", {
      label: origin,
      scheme: "https",
    });
  // Judged again where the connection opens, private or not (lib/outbound-url).
  if (!allowPrivate) await assertSafeOutboundUrl(origin, origin);
  await getDb().transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`extension-destinations:${slug}`}))`,
    );
    const mine = eq(extensionDestinations.slug, slug);
    const saved = {
      allowPrivate,
      approvedBy: by.userId,
      approvedAt: nowIso(),
    };
    const changed = await tx
      .update(extensionDestinations)
      .set(saved)
      .where(and(mine, eq(extensionDestinations.origin, origin)))
      .returning({ origin: extensionDestinations.origin });
    if (changed.length) return;
    if (
      (await tx.$count(extensionDestinations, mine)) >=
      MAX_APPROVED_DESTINATIONS
    )
      throw userError("instance.extensions.destinationsFull", {
        max: MAX_APPROVED_DESTINATIONS,
      });
    await tx.insert(extensionDestinations).values({ slug, origin, ...saved });
  });
  await recordChange(
    allowPrivate
      ? "instance.extensionDestinationApprovedPrivate"
      : "instance.extensionDestinationApproved",
    slug,
    origin,
  );
  return approvedDestinations(slug);
}

export async function removeDestination(
  slug: string,
  origin: string,
): Promise<ApprovedDestination[]> {
  requireOwnBadge(slug);
  const removed = await getDb()
    .delete(extensionDestinations)
    .where(
      and(
        eq(extensionDestinations.slug, slug),
        eq(extensionDestinations.origin, origin),
      ),
    )
    .returning({ origin: extensionDestinations.origin });
  if (removed.length)
    await recordChange("instance.extensionDestinationRemoved", slug, origin);
  return approvedDestinations(slug);
}
