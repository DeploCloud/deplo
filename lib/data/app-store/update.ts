import "server-only";

import { userError } from "../../i18n/user-error";
import { requireAppCapability } from "../node-access";
import { canGoBackFrom, lastStoreUpdate, loadStoreInstall } from "./read";
import { nextHop, nextIsMissing, releasesAbove } from "./hops";

/** Starts the App's next update and returns; the page follows it in `last`. */
export async function updateStoreApp(appId: string): Promise<void> {
  await requireAppCapability(appId, "deploy_apps");
  const install = await loadStoreInstall(appId);
  if (!install) throw userError("apps.store.notManaged");
  if (await nextIsMissing(install))
    throw userError("apps.store.versionMissing");
  if (!nextHop(await releasesAbove(install)))
    throw userError("apps.store.upToDate");
  throw new Error("The update engine is not built yet.");
}

/** Starts putting back the version and the data of before the last update, and returns. */
export async function goBackStoreApp(appId: string): Promise<void> {
  await requireAppCapability(appId, "restore_backups");
  const install = await loadStoreInstall(appId);
  if (!install) throw userError("apps.store.notManaged");
  const last = await lastStoreUpdate(install);
  if (!last || !canGoBackFrom(last, install))
    throw userError("apps.store.nothingToGoBack");
  throw new Error("The update engine is not built yet.");
}
