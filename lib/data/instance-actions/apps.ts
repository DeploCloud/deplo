import "server-only";

import { v1App } from "../../extensions/host/v1";
import { createAppFromTemplate } from "../apps/create-from-template";
import { moveAppToServer } from "../apps/source";
import {
  appState,
  applyAppSuspension,
  cancelScheduledAppClosure,
  closingApp,
  releaseAppSuspension,
  scheduleAppClosure,
} from "../team-lifecycle/app-suspension";
import { keepingAdminsATeam } from "../team-lifecycle/closure";
import { lastAppLock } from "../team-lifecycle/empty-team";
import { lifecycleLock, teamState } from "../team-lifecycle/suspension";
import { requireInstanceBadge } from "./gate";
import { onceSaved, whenFree } from "./on-saved";
import type { InstanceRunners } from "./runners";

const ACCEPTED = { accepted: true as const };
// Every lifecycle change of a team's Apps queues on that team's lock.
const teamFree = async (appId: string) =>
  whenFree(lifecycleLock((await appState(appId)).teamId));

export const appActions: InstanceRunners<
  | "apps.provision_template"
  | "apps.suspend"
  | "apps.reactivate"
  | "apps.close"
  | "apps.cancel_close"
  | "apps.move_server"
> = {
  "apps.provision_template": async ({ teamId, ...input }) => {
    requireInstanceBadge("manage_services");
    // Refuses a team that is gone; the App lands in the badge's team, which is this one.
    await teamState(teamId);
    return v1App(await createAppFromTemplate({ ...input, deploy: false }));
  },
  "apps.suspend": async ({ appId, reason, payUrl }, { actor }) => {
    requireInstanceBadge("manage_services");
    await teamFree(appId);
    return onceSaved(`apps.suspend of ${appId}`, (saved) =>
      applyAppSuspension(appId, {
        reason,
        payUrl,
        actor,
        onSaved: () => saved(ACCEPTED),
      }),
    );
  },
  "apps.reactivate": async ({ appId }, { actor }) => {
    requireInstanceBadge("manage_services");
    await teamFree(appId);
    return onceSaved(`apps.reactivate of ${appId}`, (saved) =>
      releaseAppSuspension(appId, { actor, onSaved: () => saved(ACCEPTED) }),
    );
  },
  "apps.close": async ({ appId, reason, graceDays }, { actor }) => {
    requireInstanceBadge("manage_services");
    const { teamId } = await appState(appId);
    await whenFree(lastAppLock(teamId), lifecycleLock(teamId));
    return onceSaved(`apps.close of ${appId}`, (saved) =>
      closingApp(
        appId,
        () =>
          scheduleAppClosure(appId, {
            reason,
            graceDays,
            actor,
            onSaved: (closesAt) => saved({ ...ACCEPTED, closesAt }),
          }),
        keepingAdminsATeam,
      ),
    );
  },
  "apps.cancel_close": async ({ appId }, { actor }) => {
    requireInstanceBadge("manage_services");
    await teamFree(appId);
    await cancelScheduledAppClosure(appId, { actor });
    return ACCEPTED;
  },
  // Answers with the deploy on the new server queued: the copy and the switch are that deploy's.
  "apps.move_server": async ({ appId, serverId }) => {
    requireInstanceBadge("manage_services");
    await appState(appId);
    await moveAppToServer(appId, serverId);
    return ACCEPTED;
  },
};
