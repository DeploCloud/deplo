import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { composeServiceNames } from "../../deploy/compose-stack/compose-read";
import { routedServiceSql } from "../../crons/runner/targets";
import { userError } from "../../i18n/user-error";

export function appServices(compose: string | null, slug: string): string[] {
  if (!compose) return [slug];
  const names = composeServiceNames(compose);
  return names.length > 0 ? names : [slug];
}

export async function routedServiceOf(appId: string): Promise<string | null> {
  const rows = await getDb()
    .select({ service: routedServiceSql(appsTable.id) })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  return rows[0]?.service ?? null;
}

export function assertServiceInTarget(
  service: string | null | undefined,
  app: { compose: string | null; slug: string } | null,
): void {
  if (!service) return;
  if (!app) {
    throw userError("crons.service.database");
  }
  if (!appServices(app.compose, app.slug).includes(service)) {
    throw userError("crons.service.unknown", { service });
  }
}
