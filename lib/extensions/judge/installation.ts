import "server-only";

import type { Manifest } from "@deplocloud/sdk/manifest";
import { eq } from "drizzle-orm";
// eslint-disable-next-line no-restricted-imports -- a read of the stored profile, one of the Judge's locks: nothing acts.
import { instanceProfile } from "../../data/hosting/profile";
import { getDb } from "../../db/client";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import { trustedSigner } from "../signing-keys";
import type { Run } from "./run";

export type Installation = Pick<
  typeof extensionInstallations.$inferSelect,
  "slug" | "status" | "origin" | "signedBy" | "manifest"
>;

type ProfileRow = Pick<Installation, "origin" | "signedBy" | "manifest">;

// Locks 2 and 3 of ADR-0053: from the profile and signed, then of the profile this Deplo has.
export async function profileProblem(row: ProfileRow): Promise<string | null> {
  if (row.origin !== "profile" || !trustedSigner(row.signedBy))
    return "the installation is not the profile's, signed";
  const profile = await instanceProfile();
  return profile !== "standard" &&
    (row.manifest as Partial<Manifest>).profile === profile
    ? null
    : "the extension is not for this Deplo's profile";
}

/** Whether this is the extension of the instance's own profile, signed by a key Deplo trusts; asked again on every use. */
export async function profileInstallation(row: ProfileRow): Promise<boolean> {
  return (await profileProblem(row)) === null;
}

export async function installationOf(
  run: Run,
): Promise<Installation | undefined> {
  const [row] = await getDb()
    .select({
      slug: extensionInstallations.slug,
      status: extensionInstallations.status,
      origin: extensionInstallations.origin,
      signedBy: extensionInstallations.signedBy,
      manifest: extensionInstallations.manifest,
    })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, run.installationId ?? ""))
    .limit(1);
  return row;
}
