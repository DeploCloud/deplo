import "server-only";

import { cache } from "@/lib/request-cache";
import { and, asc, eq } from "drizzle-orm";
import { actorName } from "../../auth/current-user";
import { encryptSecret } from "../../crypto";
import { getDb } from "../../db/client";
import { appPreviewEnvVars as appPreviewEnvVarsTable } from "../../db/schema/control-plane/env-vars";
import { newId, nowIso } from "../../ids";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { requireAppCapability, requireNodeCapability } from "../node-access";
import { userError } from "../../i18n/user-error";
import { ownedApp } from "./index";

export interface PreviewEnvVarDTO {
  key: string;
  type: "plain" | "secret";
  updatedAt: string;
}

export const listPreviewEnvVars = cache(
  async (appId: string): Promise<PreviewEnvVarDTO[]> => {
    await requireNodeCapability({ kind: "app", id: appId }, "manage_env");
    await ownedApp(appId);
    const rows = await getDb()
      .select({
        key: appPreviewEnvVarsTable.key,
        type: appPreviewEnvVarsTable.type,
        updatedAt: appPreviewEnvVarsTable.updatedAt,
      })
      .from(appPreviewEnvVarsTable)
      .where(eq(appPreviewEnvVarsTable.appId, appId))
      .orderBy(asc(appPreviewEnvVarsTable.key));
    return rows.map((r) => ({
      ...r,
      type: r.type === "secret" ? "secret" : "plain",
    }));
  },
);

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export async function setPreviewEnvVar(
  appId: string,
  key: string,
  value: string,
  type: "plain" | "secret" = "plain",
): Promise<void> {
  const { userId } = await requireAppCapability(appId, "manage_env");
  const app = await ownedApp(appId);
  const clean = key.trim();
  if (!ENV_KEY_RE.test(clean)) {
    throw userError("deployments.preview.variableNameInvalid", { key: clean });
  }
  const stored = await getDb()
    .select({ type: appPreviewEnvVarsTable.type })
    .from(appPreviewEnvVarsTable)
    .where(
      and(
        eq(appPreviewEnvVarsTable.appId, appId),
        eq(appPreviewEnvVarsTable.key, clean),
      ),
    )
    .limit(1);
  if (stored[0]?.type === "secret")
    throw userError("env.secretImmutable", { key: clean });
  const actor = await actorName();
  const now = nowIso();
  await getDb()
    .insert(appPreviewEnvVarsTable)
    .values({
      id: newId("penv"),
      appId,
      key: clean,
      valueEnc: encryptSecret(value),
      type,
      createdByUserId: userId,
      updatedByUserId: userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [appPreviewEnvVarsTable.appId, appPreviewEnvVarsTable.key],
      set: {
        valueEnc: encryptSecret(value),
        type,
        updatedByUserId: userId,
        updatedAt: now,
      },
    });
  await recordActivity(
    "app",
    activityText("previews.overrideSet", { key: clean, app: app.name }),
    actor,
    appId,
  );
}

export async function deletePreviewEnvVar(
  appId: string,
  key: string,
): Promise<void> {
  await requireAppCapability(appId, "manage_env");
  const app = await ownedApp(appId);
  const actor = await actorName();
  const rows = await getDb()
    .delete(appPreviewEnvVarsTable)
    .where(
      and(
        eq(appPreviewEnvVarsTable.appId, appId),
        eq(appPreviewEnvVarsTable.key, key),
      ),
    )
    .returning({ key: appPreviewEnvVarsTable.key });
  if (rows.length === 0) throw userError("env.variableNotFound");
  await recordActivity(
    "app",
    activityText("previews.overrideRemoved", { key, app: app.name }),
    actor,
    appId,
  );
}
