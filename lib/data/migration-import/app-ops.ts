import "server-only";

import { blocker, type Note } from "../../migration/note";
import type { NativeOps } from "../../migration/model";
import { DEFAULT_ROLLBACK_KEEP } from "../../types/app";
import { setAppComposeUpArgs, setAppRollbackKeep } from "../apps/settings";
import { setDeployHookEnabled } from "../deployments/deploy-hook";
import { reason, reportText } from "../../migration/report-text";

// A new app starts with Deplo's defaults, so only what differs is written.
export async function landNativeOps(
  appId: string,
  ops: NativeOps,
  isCompose: boolean,
  notes: Note[],
): Promise<void> {
  if (isCompose && ops.composeUpArgs)
    try {
      await setAppComposeUpArgs(appId, ops.composeUpArgs);
    } catch (e) {
      notes.push(
        blocker(
          reportText("settings.composeFlags", {
            flags: ops.composeUpArgs,
            error: reason(e),
          }),
        ),
      );
    }
  if (ops.rollbackKeep !== DEFAULT_ROLLBACK_KEEP)
    try {
      await setAppRollbackKeep(appId, ops.rollbackKeep);
    } catch (e) {
      notes.push(
        reportText("settings.rollbacks", {
          count: ops.rollbackKeep,
          error: reason(e),
        }),
      );
    }
  if (!ops.deployHook.enabled)
    try {
      await setDeployHookEnabled(appId, false);
    } catch (e) {
      notes.push(reportText("settings.hookStillOn", { error: reason(e) }));
    }
  else if (ops.deployHook.used) notes.push(reportText("settings.hookMoved"));
}
