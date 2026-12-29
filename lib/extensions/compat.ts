import "server-only";

import { compareSemver, type Manifest } from "@deplocloud/sdk/manifest";
import { and, eq, ne } from "drizzle-orm";

import { PRODUCT } from "../branding/current";
import { recordActivity } from "../data/activity";
import { betaFeatureOn } from "../data/beta-features/settings";
import type { DeploRead } from "../data/updates/deplo-github";
import { readReleaseDeclaration } from "../data/update-stops/declaration";
import { getDb } from "../db/client";
import { extensionInstallations } from "../db/schema/control-plane/extensions";
import { activityText } from "../i18n/activity-text";
import { requireInstanceAdmin } from "../membership";
import { DEPLO_VERSION, EXTENSION_APIS } from "../version";

/** Why a Deplo cannot run an extension: it is too old, too new, or no longer speaks its API version. */
export interface CompatProblem {
  needs: "min" | "max" | "api";
  version: string;
}

/** The comparison checkPackage makes, prereleases included. `apis` null: that Deplo does not say which it speaks. */
export function compatProblem(
  { compat }: Pick<Manifest, "compat">,
  deplo: string = DEPLO_VERSION,
  apis: readonly string[] | null = EXTENSION_APIS,
): CompatProblem | null {
  const { apiVersion, deploMin, deploMax } = compat;
  if (apis && !apis.includes(apiVersion))
    return { needs: "api", version: apiVersion };
  if (compareSemver(deplo, deploMin) < 0)
    return { needs: "min", version: deploMin };
  if (deploMax && compareSemver(deplo, deploMax) > 0)
    return { needs: "max", version: deploMax };
  return null;
}

export interface StrandedExtension extends CompatProblem {
  id: string;
  name: string;
}

/** The working extensions a newer Deplo would stop; it never holds the update back. */
export async function extensionsStoppedByUpdate(
  version: string,
  read?: DeploRead,
): Promise<StrandedExtension[]> {
  await requireInstanceAdmin();
  if (!(await betaFeatureOn("extensions"))) return [];
  const rows = await getDb()
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.status, "active"))
    .orderBy(extensionInstallations.slug);
  if (rows.length === 0) return [];
  const apis =
    (await readReleaseDeclaration(version, read))?.extensionApis ?? null;
  return rows.flatMap((r) => {
    const m = r.manifest as Manifest;
    const problem = compatProblem(m, version, apis);
    return problem ? [{ id: r.id, name: m.name, ...problem }] : [];
  });
}

/** At every start: stops the extensions this Deplo cannot run, and brings back the ones it can again. Data stays. */
export async function reconcileCompat(): Promise<void> {
  const rows = await getDb()
    .select()
    .from(extensionInstallations)
    .where(ne(extensionInstallations.status, "removed"));
  for (const row of rows) {
    const { compat, name } = row.manifest as Partial<Manifest>;
    if (!compat) continue;
    const status = compatProblem({ compat }) ? "incompatible" : "active";
    if (status === row.status) continue;
    const changed = await getDb()
      .update(extensionInstallations)
      .set({ status })
      .where(
        and(
          eq(extensionInstallations.id, row.id),
          eq(extensionInstallations.status, row.status),
        ),
      )
      .returning({ id: extensionInstallations.id });
    if (changed.length === 0) continue;
    await recordActivity(
      "instance",
      activityText(
        status === "active"
          ? "instance.extensionCompatible"
          : "instance.extensionIncompatible",
        { name: name ?? row.slug, version: DEPLO_VERSION },
      ),
      PRODUCT,
    );
  }
}
