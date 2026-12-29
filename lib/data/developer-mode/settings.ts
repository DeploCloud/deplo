import "server-only";

import { eq } from "drizzle-orm";

import { actorName } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { DEPLO_REPO } from "../../version";
import { recordActivity } from "../activity";
import {
  describeFailure,
  GH_HEADERS,
  GH_TIMEOUT_MS,
} from "../updates/deplo-github";
import { ANON, githubRequest } from "../../github/limit";
import { SETTINGS_ID } from "../instance-settings/settings-store";
import { userError } from "../../i18n/user-error";
import { activityText, type ActivityText } from "../../i18n/activity-text";

export interface DeveloperMode {
  enabled: boolean;
  /** It was turned on since the instance left stable, whichever channel is picked now. */
  unlocked: boolean;
  branch: string;
}

/** Ungated: the update check reads it with no one signed in. On only while canary is too. */
export async function developerMode(): Promise<DeveloperMode> {
  const [row] = await getDb()
    .select({
      enabled: instanceSettings.devMode,
      unlocked: instanceSettings.devModeUnlocked,
      canary: instanceSettings.canaryReleases,
      branch: instanceSettings.devModeBranch,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  return {
    enabled: Boolean(row?.enabled && row.canary),
    unlocked: Boolean((row?.unlocked || row?.enabled) && row.canary),
    branch: row?.branch || "main",
  };
}

export async function readDeveloperMode(): Promise<DeveloperMode> {
  await requireInstanceAdmin();
  return developerMode();
}

async function save(set: Partial<typeof instanceSettings.$inferInsert>) {
  const values = { ...set, updatedAt: nowIso() };
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, ...values })
    .onConflictDoUpdate({ target: instanceSettings.id, set: values });
}

async function record(text: ActivityText) {
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  await recordActivity("instance", text, actor, null, teamId);
}

export async function setDeveloperMode(
  enabled: boolean,
): Promise<DeveloperMode> {
  await requireInstanceAdmin();
  const [row] = await getDb()
    .select({
      enabled: instanceSettings.devMode,
      canary: instanceSettings.canaryReleases,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  if (enabled && !row?.canary)
    throw userError("instance.developerMode.needsCanary");
  if (Boolean(row?.enabled) !== enabled) {
    // Off writes it too: a mode turned on before this column existed stays unlocked.
    await save({ devMode: enabled, devModeUnlocked: true });
    await record(
      activityText(enabled ? "instance.devModeOn" : "instance.devModeOff"),
    );
  }
  return developerMode();
}

// git check-ref-format, minus what no branch of the repository would use.
const BRANCH =
  /^(?!.*\.\.)(?!.*\/\/)(?!.*\.lock$)[A-Za-z0-9][\w./-]{0,199}(?<![./])$/;

export async function setDeveloperModeBranch(
  input: string,
): Promise<DeveloperMode> {
  await requireInstanceAdmin();
  const branch = input.trim();
  if (!BRANCH.test(branch))
    throw userError("instance.developerMode.branchInvalid", { branch });
  const now = await developerMode();
  if (!now.enabled) throw userError("instance.developerMode.off");
  if (branch === now.branch) return now;
  const res = await githubRequest(
    `https://api.github.com/repos/${DEPLO_REPO}/branches/${branch.split("/").map(encodeURIComponent).join("/")}`,
    {
      bucket: ANON,
      headers: GH_HEADERS,
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
      cache: "no-store",
    },
  );
  if (res.status === 404)
    throw userError("instance.developerMode.branchMissing", {
      repo: DEPLO_REPO,
      branch,
    });
  if (!res.ok) throw new Error(describeFailure(res));
  await save({ devModeBranch: branch });
  await record(activityText("instance.devModeBranch", { branch }));
  return { ...now, branch };
}
