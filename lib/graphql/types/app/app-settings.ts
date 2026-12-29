import { builder } from "../../builder";
import { AppRef, reloadApp } from "./app-object";
import { setAppBuildServer } from "@/lib/data/apps/build-settings";
import {
  setAutoDeploy,
  setAppFramework,
  setAppComposeUpArgs,
  setAppRestartLoopGuard,
  setAppReplicas,
  setAppStickySessions,
  setAppRestartWhenUnresponsive,
  setAppScreenshots,
  setAppRollbackKeep,
} from "@/lib/data/apps/settings";
import { setDeployHookEnabled } from "@/lib/data/deployments/deploy-hook";
import { setConsoleEnabled } from "@/lib/data/console";
import { setStoreAppAutoUpdate } from "@/lib/data/app-store/settings";

const AppSettingsInput = builder.inputType("AppSettingsInput", {
  description:
    "An App's settings, one field each. Only the fields sent change; a field sent as null clears it where that is allowed.",
  fields: (t) => ({
    autoDeploy: t.boolean({
      description: "Deploy on every push to the App's branch.",
    }),
    buildServerId: t.id({
      description:
        "Which server BUILDS this App. Null is Automatic (a build-only server if the fleet has one this team can reach and its architecture matches, otherwise where the App runs); the App's own server id means 'always build here'. Never starts a deploy.",
    }),
    buildFallback: t.boolean({
      description:
        "When the build server cannot compile: try the fleet's build fallbacks and then the App's own server (true, the default), or fail the deploy.",
    }),
    composeUpArgs: t.string({
      description:
        "Extra flags appended to this App's `docker compose up`, null clears them. Refuses anything that isn't a plain flag, and any flag that would choose the project, stack file or env-file.",
    }),
    consoleEnabled: t.boolean({
      description:
        "The container console. Off closes the sessions already open and hides the console everywhere.",
    }),
    deployHookEnabled: t.boolean({
      description:
        "The deploy hook. Off, the endpoint refuses every call, whatever URL or API token it carries.",
    }),
    framework: t.string({
      description:
        'Correct the framework Deplo recognised (a catalog id such as "vite"), or null to trust detection again. Survives every later deploy\'s re-detection.',
    }),
    replicas: t.int({
      description:
        "Run a single-image App as 1 to 10 replicas. Refused with a Volume, a Bind or a published host port. Applies from the next deploy.",
    }),
    restartLoopGuard: t.boolean({
      description: "Restart loop protection. Applies at once.",
    }),
    restartWhenUnresponsive: t.boolean({
      description:
        "Restart the App when it stops answering. Applies from the next deploy.",
    }),
    rollbackKeep: t.int({
      description:
        "How many previous deployments the App can be rolled back to (0-20, default 1): the server keeps this many images behind the running one, and at most 1 while its disk is almost full. Lowering it removes nothing now; raising it cannot bring back images already removed.",
    }),
    screenshots: t.boolean({
      description:
        "Deployment screenshots. Off stops taking them and deletes every saved one.",
    }),
    storeAutoUpdate: t.boolean({
      description:
        "Install the updates of an App from the App Store by itself. Refused for an App that does not follow it.",
    }),
    stickySessions: t.boolean({
      description:
        "Keep each visitor on the same replica with a cookie. Needs more than one replica. Applies from the next deploy.",
    }),
  }),
});

builder.mutationFields((t) => ({
  updateAppSettings: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    description:
      "Change any of an App's settings in one call. Settings apply in the order listed in AppSettingsInput; if one is refused, the ones before it stay applied.",
    args: {
      id: t.arg.id({ required: true }),
      input: t.arg({ type: AppSettingsInput, required: true }),
    },
    resolve: async (_r, { id, input: s }) => {
      if (s.autoDeploy != null) await setAutoDeploy(id, s.autoDeploy);
      if (s.buildServerId !== undefined || s.buildFallback != null)
        await setAppBuildServer(id, {
          buildServerId: s.buildServerId,
          buildFallback: s.buildFallback ?? undefined,
        });
      if (s.composeUpArgs !== undefined)
        await setAppComposeUpArgs(id, s.composeUpArgs);
      if (s.consoleEnabled != null)
        await setConsoleEnabled(id, s.consoleEnabled);
      if (s.deployHookEnabled != null)
        await setDeployHookEnabled(id, s.deployHookEnabled);
      if (s.framework !== undefined) await setAppFramework(id, s.framework);
      if (s.replicas != null) await setAppReplicas(id, s.replicas);
      if (s.restartLoopGuard != null)
        await setAppRestartLoopGuard(id, s.restartLoopGuard);
      if (s.restartWhenUnresponsive != null)
        await setAppRestartWhenUnresponsive(id, s.restartWhenUnresponsive);
      if (s.rollbackKeep != null) await setAppRollbackKeep(id, s.rollbackKeep);
      if (s.screenshots != null) await setAppScreenshots(id, s.screenshots);
      if (s.stickySessions != null)
        await setAppStickySessions(id, s.stickySessions);
      if (s.storeAutoUpdate != null)
        await setStoreAppAutoUpdate(id, s.storeAutoUpdate);
      return reloadApp(id);
    },
  }),
}));
