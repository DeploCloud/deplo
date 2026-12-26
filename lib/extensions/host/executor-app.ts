import "server-only";

// Group 3 of the writes: domains, variables, basic auth, crons, previews and security updates of an app,
// and the app's console (group 4).
import type {
  BasicAuthUser,
  CronJob,
  EnvVar,
  WriteAction,
  writeInputs,
} from "@deplocloud/sdk/manifest";
import type { z } from "zod";

import {
  addBasicAuthUser,
  removeBasicAuthUser,
  updateBasicAuthUserPassword,
  type BasicAuthUserDTO,
} from "../../data/basic-auth";
import type { CronJobDTO } from "../../data/crons/dto";
import {
  createCronJob,
  deleteCronJob,
  setCronEnabled,
  updateCronJob,
} from "../../data/crons/job-crud";
import { CONSOLE_OFF_MESSAGE, execInContainer } from "../../data/console";
import { cancelCronRun, runCronJobNow } from "../../data/crons/runs";
import { loadDomainsForApp } from "../../data/app-graph-load";
import { addDomain, removeDomain, updateDomain } from "../../data/domains/crud";
import { verifyDomain } from "../../data/domains/dns-check";
import { setPrimaryDomain } from "../../data/domains/primary-domain";
import {
  addEnv,
  deleteEnv,
  listEnv,
  setEnvNote,
  upsertEnv,
} from "../../data/env";
import {
  approvePreview,
  deployPullRequest,
  destroyPreview,
  redeployPreview,
  setAppPreviewSettings,
} from "../../data/previews";
import {
  ignoreSecurityUpdate,
  unignoreSecurityUpdate,
} from "../../data/security-updates/ignore";
import { rerouteApp } from "../../deploy/build/reroute";
import { isRoutableDomain } from "../../deploy/cloudflare";
import { parseEnvFile } from "../../env-file";
import { errorParam, userError } from "../../i18n/user-error";
import { requireActiveTeamId } from "../../membership";
import { v1Domain, V1Error } from "./v1";

/** The runners of some writes, each on the SDK schema's parsed input. */
export type WriteRunners<A extends WriteAction> = {
  [K in A]: (i: z.output<(typeof writeInputs)[K]>) => Promise<unknown>;
};

// As the GraphQL mutations do: the change is saved, then the app's routing is applied.
async function reroute(
  appId: string,
  key: "api.routing.domainNotApplied" | "api.routing.notApplied",
  done: "saved" | "removed" = "saved",
): Promise<void> {
  try {
    await rerouteApp(appId);
  } catch (e) {
    throw userError(key, { done, error: errorParam(e) });
  }
}

// A template's App: whoever adds a domain by its name alone means where the primary one goes.
async function primaryTarget(
  appId: string,
): Promise<{ service?: string; port?: number }> {
  const primary = (await loadDomainsForApp(appId)).find((d) => d.primary);
  return primary?.service
    ? { service: primary.service, port: primary.port ?? undefined }
    : {};
}

const login = (u: BasicAuthUserDTO): BasicAuthUser => ({
  id: u.id,
  appId: u.appId,
  username: u.username,
  createdAt: u.createdAt,
  updatedAt: u.updatedAt,
});

const cronJob = (j: CronJobDTO): CronJob => ({
  id: j.id,
  appId: j.appId!,
  name: j.name,
  description: j.description,
  command: j.command,
  schedule: j.schedule,
  timezone: j.timezone,
  enabled: j.enabled,
  service: j.service,
  overlap: j.overlap,
  timeoutSeconds: j.timeoutSeconds,
  maxAttempts: j.maxAttempts,
  envKeys: j.envKeys,
  lastRunAt: j.lastRunAt,
  lastStatus: j.lastStatus,
  nextRunAt: j.nextRunAt,
});

const env = async (appId: string, key: string): Promise<EnvVar> => {
  const e = (await listEnv(appId)).find((v) => v.key === key.trim())!;
  return {
    id: e.id,
    key: e.key,
    value: e.masked ? null : e.value,
    secret: e.type === "secret",
  };
};

// The input less its routing fields, as lib/data takes it.
function without<T extends object, K extends keyof T>(
  v: T,
  ...keys: K[]
): Omit<T, K> {
  const o = { ...v };
  for (const k of keys) delete o[k];
  return o;
}

// As the GraphQL resolver does: a key without a value keeps the one stored.
const cronInput = <T extends { env?: { key: string; value?: string }[] }>(
  i: T,
) => ({
  ...i,
  env: i.env?.map((e) => ({ key: e.key, value: e.value ?? null })),
});

const accepted = (previewId: string) => ({
  accepted: true as const,
  previewId,
});

// Each input is the MCP tool's; the lib/data calls its GraphQL mutation makes, in the same order.
export const APP_FEATURE_WRITES: WriteRunners<
  | "domains.write"
  | "domains.delete"
  | "apps.env.write"
  | "apps.env.delete"
  | "apps.basic_auth.write"
  | "apps.crons.manage"
  | "apps.previews.manage"
  | "apps.security.ignore"
  | "apps.console"
> = {
  "domains.write": async (i) => {
    if (i.op === "add") {
      const config = without(i, "op", "appId", "name");
      const d = await addDomain(i.appId, i.name, {
        ...(i.service === undefined &&
          i.port === undefined &&
          (await primaryTarget(i.appId))),
        ...config,
      });
      await reroute(i.appId, "api.routing.domainNotApplied");
      return v1Domain(d, await requireActiveTeamId());
    }
    if (i.op === "update") {
      await reroute(
        await updateDomain(i.id, without(i, "op", "teamId", "id")),
        "api.routing.domainNotApplied",
      );
    } else if (i.op === "verify") {
      const d = await verifyDomain(i.id);
      if (d.statusChanged || isRoutableDomain(d))
        await reroute(d.appId, "api.routing.domainNotApplied");
    } else
      await reroute(
        await setPrimaryDomain(i.id),
        "api.routing.domainNotApplied",
      );
    return null;
  },
  "domains.delete": async ({ id }) => {
    await reroute(
      await removeDomain(id),
      "api.routing.domainNotApplied",
      "removed",
    );
    return null;
  },
  "apps.env.write": async (i) => {
    if (i.op === "set") {
      const type = i.secret === false ? "plain" : "secret";
      await upsertEnv({
        appId: i.appId,
        key: i.key,
        value: i.value,
        type,
        note: i.note,
      });
      return env(i.appId, i.key);
    }
    if (i.op === "import") {
      const entries = parseEnvFile(i.blob).map(({ key, value, note }) => ({
        key,
        value,
        note,
      }));
      const { added, skippedSecrets } = await addEnv(i.appId, entries);
      return { added, skippedSecrets };
    }
    await setEnvNote(i.id, i.note ?? null);
    return null;
  },
  "apps.env.delete": async ({ id }) => {
    await deleteEnv(id);
    return null;
  },
  "apps.basic_auth.write": async (i) => {
    if (i.op === "add") {
      const u = await addBasicAuthUser(i.appId, i.username, i.password);
      await reroute(i.appId, "api.routing.notApplied");
      return login(u);
    }
    if (i.op === "update")
      await reroute(
        (await updateBasicAuthUserPassword(i.id, i.password)).appId,
        "api.routing.notApplied",
      );
    else
      await reroute(await removeBasicAuthUser(i.id), "api.routing.notApplied");
    return null;
  },
  "apps.crons.manage": async (i) => {
    if (i.op === "create") {
      const input = cronInput({ enabled: true, ...without(i, "op", "appId") });
      return cronJob(await createCronJob("app", i.appId, input));
    }
    if (i.op === "update") {
      await updateCronJob(i.id, cronInput(without(i, "op", "teamId", "id")));
    } else if (i.op === "delete") await deleteCronJob(i.id);
    else if (i.op === "run")
      return { accepted: true as const, runId: (await runCronJobNow(i.id)).id };
    else if (i.op === "cancel") await cancelCronRun(i.id);
    else await setCronEnabled("app", i.appId, i.enabled);
    return null;
  },
  "apps.previews.manage": async (i) => {
    if (i.op === "settings") {
      await setAppPreviewSettings(i.appId, {
        ...without(i, "op", "appId"),
        requiredLabels: i.requiredLabels && i.requiredLabels.join("\n"),
      });
      return null;
    }
    if (i.op === "deploy")
      return accepted((await deployPullRequest(i.appId, i.prNumber)).id);
    if (i.op === "redeploy") return accepted((await redeployPreview(i.id)).id);
    if (i.op === "approve") return accepted((await approvePreview(i.id)).id);
    await destroyPreview(i.id);
    return null;
  },
  "apps.security.ignore": async (i) => {
    if (i.op === "ignore")
      await ignoreSecurityUpdate({
        appId: i.appId,
        vulnIds: i.vulnIds,
        reason: i.reason,
        days: i.days,
      });
    else await unignoreSecurityUpdate({ appId: i.appId, vulnIds: i.vulnIds });
    return null;
  },
  // Deplo's one-shot exec; its refusal of a console a person never turned on becomes a code.
  "apps.console": async ({ appId, command, target }) => {
    const { output } = await execInContainer(appId, command, target);
    if (output === CONSOLE_OFF_MESSAGE)
      throw new V1Error("BAD_INPUT", "The console is turned off for this app.");
    return { output };
  },
};
