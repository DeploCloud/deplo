import "server-only";

import { actorName, getCurrentUser } from "../../auth/current-user";
import { requireAppCapability } from "../node-access";
import { startGoBack, startUpdate } from "./engine";

/** Starts the App's next update and returns; the page follows it in `last`. */
export async function updateStoreApp(appId: string): Promise<void> {
  await requireAppCapability(appId, "deploy_apps");
  await startUpdate(appId, {
    automatic: false,
    actor: await actorName(),
    userId: (await getCurrentUser())?.id ?? null,
  });
}

/** Starts putting back the version and the data of before the last update, and returns. */
export async function goBackStoreApp(appId: string): Promise<void> {
  await requireAppCapability(appId, "restore_backups", { whileStuck: true });
  await startGoBack(appId, await actorName());
}
