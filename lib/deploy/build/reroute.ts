import { appTraefikOverrides } from "../../data/apps/traefik-labels";
import "server-only";

import { inArray } from "drizzle-orm";

import { ipAssignments } from "../../db/schema/control-plane/network";
import { loadAppGraph } from "../../data/app-graph-load";
import { basicAuthUsersValue } from "../../data/basic-auth";
import { primaryDomainName } from "../../data/domains/primary-domain";
import { withKeyedLock } from "../../data/keyed-mutex";
import { connectAgent } from "../../infra/agent-client/connect";
import { REROUTE_SERVICES_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { changedServices, composeFailureLine } from "./reroute-services";
import type { App, AppStatus } from "../../types/app";
import {
  mapLimit,
  usesComposeStack,
  usesPastedCompose,
  messageOf,
} from "../../utils";
import { forcedComposeUpArgs, parseComposeUpArgs } from "../compose-args";
import { buildComposeStack } from "../compose-stack/render";
import { stackName } from "../deploy-key";
import { fileBindsUnderFilesDir } from "../file-binds";
import { deployNetwork, explainNetworkError } from "../network";
import { portProbeOn } from "../port-probe";
import { rebindPortMappings, renderCompose } from "./compose-render";
import { composeFilesDir, takenNamesForApp } from "./compose-stack-deploy";
import { anchorSourcePaths, sourceComposeDir } from "./source-compose";
import { appEnv, appEnvKeys } from "./deploy-env";
import { routableForDeploy } from "./deploy-routes";
import { owningServerIdForDeployKey } from "./stack-lifecycle";
import {
  parseStackHealthCheck,
  parseStackPorts,
  parseStackReplicas,
  stackRunsAgentProbe,
  parseStackResources,
  readStackEnvFromYaml,
  readStackImageFromYaml,
  readStackVolumesFromYaml,
} from "./stack-yaml";
import { heldByStoreUpdate } from "../../data/app-store/guard";
import { isPausedForMove } from "../../data/deplo-move/source-guard";
import { getServerById } from "../../data/servers/roster";
import { ensureAppCertificates } from "../../data/certificates/sync";
import {
  appAddresses,
  portBindingFor,
  portsNeedAddress,
  releasedOn,
  releasesWaitingOn,
  stopWaiting,
} from "../../data/ip-pool/binding";
import { isSuspended } from "../../data/team-lifecycle/bounds";
import { ensureFileBinds } from "../ensure-file-binds";

const DEFERS_REROUTE = new Set<AppStatus>([
  "idle",
  "stopping",
  "queued",
  "building",
  "restoring",
]);

export async function rerouteApp(
  appId: string,
  // start: a stopped container keeps the ports it was made with, whatever the stack file says.
  // listensOn: the port a deploy just found the App on.
  opts: { start?: boolean; listensOn?: number } = {},
): Promise<"rerouted" | "unchanged" | "deferred"> {
  // ponytail: per-process, like every other lock here. Two control planes on one
  // database still race; a Postgres advisory lock is the fix if that ever ships.
  return withKeyedLock(`app-lifecycle:${appId}`, () =>
    rerouteAppLocked(appId, opts.start ?? false, opts.listensOn),
  );
}

type Rerouted = "rerouted" | "unchanged" | "deferred";

async function rerouteAppLocked(
  appId: string,
  start: boolean,
  listensOn?: number,
): Promise<Rerouted> {
  // Re-applying would start a stack a copy of this Deplo is reading (ADR-0035); the next deploy applies it.
  if (await isPausedForMove("app", appId)) return "deferred";
  // An App Store update stopped it, or left its data to be put back: its own deploy or Go back renders it again.
  if (await heldByStoreUpdate(appId)) return "deferred";
  const project = await loadAppGraph(appId);
  if (!project) return "deferred";
  // It would bring a suspended App up; the reactivation renders it again.
  if (!start && (await isSuspended(project.teamId, appId))) return "deferred";
  const serverId = await owningServerIdForDeployKey(project.slug);
  if (!serverId) return "deferred";
  await ensureAppCertificates(appId, [serverId]);
  const waiting = await releasesWaitingOn("app", appId, serverId);
  const whole =
    waiting.length > 0 ||
    (start &&
      (await releasedOn({ id: appId, teamId: project.teamId, serverId }))
        .length > 0);
  const done = await rerouteOn(project, serverId, whole, listensOn);
  if (waiting.length > 0 && done !== "deferred")
    await stopWaiting("app", appId, inArray(ipAssignments.id, waiting));
  return done;
}

async function rerouteOn(
  project: App,
  serverId: string,
  whole: boolean,
  listensOn?: number,
): Promise<Rerouted> {
  const appId = project.id;
  const deployKey = project.slug;
  const name = stackName(deployKey);

  const primary = await primaryDomainName(appId);
  const routes = await routableForDeploy(appId, "production", primary);

  const hasCompose = Boolean(project.compose && project.compose.trim());
  const useCompose = usesComposeStack(project);

  const conn = await connectAgent(serverId);
  try {
    const current = await conn.readStack(deployKey);
    if (!current.exists) return "deferred";

    let rendered: string;
    let mounts: { path: string; content: string }[] = [];
    if (useCompose && hasCompose) {
      // A stack read from the app's source runs from the agent's working copy of it.
      const sourceDir = !usesPastedCompose(project)
        ? sourceComposeDir(
            deployKey,
            project.repo ? project.build.rootDirectory : "",
          )
        : null;
      rendered = buildComposeStack({
        ...(await appTraefikOverrides(appId)),
        // A stack read from the repository never routes by its own traefik labels.
        ...(sourceDir ? { allowTraefikLabels: false } : {}),
        compose: sourceDir
          ? anchorSourcePaths(project.compose ?? "", sourceDir)
          : (project.compose ?? ""),
        name,
        onWarn: (message) => console.warn(`[deplo] ${appId}: ${message}`),
        takenNames: await takenNamesForApp(project, appId),
        network: deployNetwork(project),
        dockerVersion: (await getServerById(serverId))?.dockerVersion,
        // A reroute keeps the port check the stack runs now.
        agentProbe: stackRunsAgentProbe(current.yaml),
        deployKey,
        appId,
        domainRoutes: routes,
        filesDir: sourceDir ?? composeFilesDir(deployKey),
        basicAuthUsers: await basicAuthUsersValue(appId),
        // Omitting these would silently unmount storage or lift limits: a compose stack is re-rendered, not read back.
        envKeys: await appEnvKeys(appId),
        volumes: project.volumes,
        stickySessions: project.stickySessions,
        resources: project.resources,
        portBinding: await portBindingFor({ ...project, id: appId }),
      });
      mounts = (project.mounts ?? []).map((m) => ({
        path: m.filePath,
        content: m.content,
      }));
    } else {
      const image = readStackImageFromYaml(current.yaml, name);
      if (!image) return "deferred";
      const saved = await appEnv(appId);
      const env = { ...(readStackEnvFromYaml(current.yaml, name) ?? saved) };
      const injectPort = project.source !== "docker-image";
      const wanted = project.build.port;
      if (listensOn && injectPort && !("PORT" in saved))
        env.PORT = String(listensOn);
      // The container listens on the PORT it was started with: one saved since then waits for the next deploy.
      const port =
        injectPort && !("PORT" in saved) ? Number(env.PORT) || wanted : wanted;
      const volumes = readStackVolumesFromYaml(current.yaml, name);
      const basicAuthUsers = await basicAuthUsersValue(appId);
      rendered = renderCompose({
        ...(await appTraefikOverrides(appId)),
        name,
        image,
        port,
        appId,
        deployKey,
        network: deployNetwork(project),
        routes: routes.map((r) => (r.port === wanted ? { ...r, port } : r)),
        env,
        basicAuthUsers,
        injectPort,
        volumes,
        ports: rebindPortMappings(
          parseStackPorts(current.yaml, name),
          (await appAddresses({ ...project, id: appId }))[0] ?? null,
          await portsNeedAddress({ ...project, id: appId }),
        ),
        healthCheckKeys: portProbeOn(
          parseStackHealthCheck(current.yaml, name),
          port,
        ),
        resourceKeys: parseStackResources(current.yaml, name),
        replicas: parseStackReplicas(current.yaml, name),
        // Routing is what a reroute renders again, and the cookie is routing.
        stickySessions: project.stickySessions,
      });
    }

    if (!whole && current.yaml === rendered) return "unchanged";

    if (DEFERS_REROUTE.has(project.status)) return "deferred";

    const env = useCompose && hasCompose ? await appEnv(appId) : {};
    await ensureFileBinds(
      conn,
      deployKey,
      fileBindsUnderFilesDir(
        rendered,
        composeFilesDir(deployKey),
        mounts.map((m) => m.path),
        (project.volumes ?? [])
          .filter((v) => v.type === "app")
          .map((v) => v.projectPath ?? ""),
      ),
      (level, text) => {
        if (level === "warn") console.warn(`[deplo] ${appId}: ${text}`);
      },
    );
    // Only what changed comes up again, without its dependencies: a stopped database stays stopped.
    const only =
      !whole &&
      (await capabilitiesOf(conn)).includes(REROUTE_SERVICES_CAPABILITY)
        ? changedServices(current.yaml, rendered)
        : null;
    if (only?.length === 0) return "unchanged";
    const r = await conn.reroute({
      slug: deployKey,
      composeYaml: rendered,
      env,
      mounts,
      network: deployNetwork(project),
      composeUpArgs: whole
        ? forcedComposeUpArgs(project.composeUpArgs).args
        : parseComposeUpArgs(project.composeUpArgs),
      ...(only ? { services: only } : {}),
    });
    if (!r.ok)
      throw new Error(
        explainNetworkError(
          composeFailureLine(r.error || "agent failed to reroute the stack"),
        ),
      );
    return "rerouted";
  } finally {
    conn.close();
  }
}

// An agent that cannot say what it supports gets the whole stack brought up, as before.
async function capabilitiesOf(conn: {
  hello(): Promise<{ capabilities?: string[] }>;
}): Promise<string[]> {
  try {
    return (await conn.hello()).capabilities ?? [];
  } catch {
    return [];
  }
}

export async function reapplyNetworkAfterMove(appIds: string[]): Promise<void> {
  await mapLimit(appIds, 4, async (id) => {
    try {
      await rerouteApp(id);
    } catch (e) {
      console.warn(
        `[deplo] ${id} was moved but could not be put on its new network: ${messageOf(
          e,
        )}`,
      );
    }
  });
}
