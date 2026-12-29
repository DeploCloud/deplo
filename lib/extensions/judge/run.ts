import "server-only";

import { getDb } from "../../db/client";
import { extensionRuns } from "../../db/schema/control-plane/extensions";
import { newId, nowIso } from "../../ids";

export type Trigger = "ui" | "cron" | "event" | "webhook" | "install";

/** One trigger: a click runs for its person, anything else runs as the extension alone. */
export interface Run {
  id: string;
  // Null only on Deplo's own drop of data no installation is on record for.
  installationId: string | null;
  teamId: string | null;
  userId: string | null;
  fn: string | null;
}

/** Opens the group every decision of one trigger lands in; no row, no run. */
export async function openRun(input: {
  installationId: string | null;
  trigger: Trigger;
  teamId: string | null;
  // The clicked function on a "ui" run, else the name the extension gives its work.
  mainAction: string;
  userId?: string;
}): Promise<Run> {
  const userId = input.userId ?? null;
  if ((input.trigger === "ui") !== (userId !== null))
    throw new Error("Only a click runs for a person.");
  if (input.installationId === null && input.trigger !== "install")
    throw new Error("Only Deplo runs with no installation.");
  const id = newId("extrun");
  await getDb().insert(extensionRuns).values({
    id,
    installationId: input.installationId,
    teamId: input.teamId,
    triggeredByUser: userId,
    trigger: input.trigger,
    mainAction: input.mainAction,
    startedAt: nowIso(),
  });
  return {
    id,
    installationId: input.installationId,
    teamId: input.teamId,
    userId,
    fn: userId ? input.mainAction : null,
  };
}
