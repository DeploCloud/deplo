import { appTraefikOverrides } from "../../data/apps/traefik-labels";
import "server-only";

import { loadAppGraph } from "../../data/app-graph-load";
import { loadAppConnectorToken } from "../../data/clusters/app-tunnel";
import { appStartsUnderLease } from "../../data/clusters/supervise";
import { withAppConnector } from "../app-connector";
import { basicAuthUsersValue } from "../../data/basic-auth";
import { primaryDomainName } from "../../data/domains/primary-domain";
import { withKeyedLock } from "../../data/keyed-mutex";
import { connectAgent } from "../../infra/agent-client/connect";
import { REROUTE_SERVICES_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { changedServices, composeFailureLine } from "./reroute-services";
import type { App, AppStatus } from "../../types/app";
import { mapLimit, usesComposeStack, usesPastedCompose } from "../../utils";
import { ensureFileBinds } from "../agent-deploy";
import { parseComposeUpArgs } from "../compose-args";
import { buildComposeStack } from "../compose-stack/render";
import { stackName } from "../deploy-key";
import { fileBindsUnderFilesDir } from "../file-binds";
import { deployNetwork, explainNetworkError } from "../network";
import { renderCompose } from "./compose-render";
import { composeFilesDir, takenNamesForApp } from "./compose-stack-deploy";
import { anchorSourcePaths, sourceComposeDir } from "./source-compose";
import { appEnv, appEnvKeys } from "./deploy-env";
import { routableForDeploy } from "./deploy-routes";
import { owningServerIdsForDeployKey } from "./stack-lifecycle";
import {
  parseStackHealthCheck,
  parseStackPorts,
  parseStackReplicas,
  parseStackScaled,
  stackRunsAgentProbe,
  parseStackResources,
  readStackEnvFromYaml,
  readStackImageFromYaml,
  readStackVolumesFromYaml,
} from "./stack-yaml";
import { isPausedForMove } from "../../data/deplo-move/source-guard";
import { getServerById } from "../../data/servers/roster";
import { offerReroutedBundle } from "../failover-offer";
import { ensureAppCertificates } from "../../data/certificates/sync";

const DEFERS_REROUTE = new Set<AppStatus>([
  "idle",
  "stopping",
  "queued",
  "building",
  "restoring",
]);

export async function rerouteApp(
  appId: string,
): Promise<"rerouted" | "unchanged" | "deferred"> {
  // ponytail: per-process, like every other lock here. Two control planes on one
  return withKeyedLock(`app-lifecycle:${appId}`, () => rerouteAppLocked(appId));
}

type Rerouted = "rerouted" | "unchanged" | "deferred";

// Each server that runs replicas has its own render of the stack; all are tried before a failure is reported.
async function rerouteAppLocked(appId: string): Promise<Rerouted> {
  // Re-applying would start a stack a copy of this Deplo is reading (ADR-0035); the next deploy applies it.
  if (await isPausedForMove("app", appId)) return "deferred";
  const project = await loadAppGraph(appId);
  if (!project) return "deferred";
  const serverIds = await owningServerIdsForDeployKey(project.slug);
  if (serverIds.length === 0) return "deferred";
  await ensureAppCertificates(appId, serverIds);
  const results: Rerouted[] = [];
  let failed: unknown = null;
  for (const serverId of serverIds)
    try {
      results.push(await rerouteOn(project, serverId, serverIds.length > 1));
    } catch (e) {
      failed ??= e;
    }
  if (failed) throw failed;
  if (results.includes("rerouted")) return "rerouted";
  return results.every((r) => r === "unchanged") ? "unchanged" : "deferred";
}

async function rerouteOn(
  project: App,
  serverId: string,
  spread: boolean,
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
        underLease: await appStartsUnderLease(project),
      });
      mounts = (project.mounts ?? []).map((m) => ({
        path: m.filePath,
        content: m.content,
      }));
    } else {
      const image = readStackImageFromYaml(current.yaml, name);
      if (!image) return "deferred";
      const env =
        readStackEnvFromYaml(current.yaml, name) ?? (await appEnv(appId));
      const volumes = readStackVolumesFromYaml(current.yaml, name);
      const basicAuthUsers = await basicAuthUsersValue(appId);
      rendered = renderCompose({
        ...(await appTraefikOverrides(appId)),
        name,
        image,
        port: project.build.port,
        appId,
        deployKey,
        network: deployNetwork(project),
        routes,
        env,
        basicAuthUsers,
        injectPort: project.source !== "docker-image",
        volumes,
        ports: parseStackPorts(current.yaml, name),
        healthCheckKeys: parseStackHealthCheck(current.yaml, name),
        resourceKeys: parseStackResources(current.yaml, name),
        replicas: parseStackReplicas(current.yaml, name),
        // Routing is what a reroute renders again, and the cookie is routing.
        stickySessions: project.stickySessions,
        scaled: spread || parseStackScaled(current.yaml, name),
        underLease: await appStartsUnderLease(project),
      });
    }

    // The App's tunnel connector is part of its stack, so a re-render keeps it.
    const connector = await loadAppConnectorToken(appId);
    if (connector) rendered = withAppConnector(rendered, deployKey, connector);

    if (current.yaml === rendered) return "unchanged";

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
    const only = (await capabilitiesOf(conn)).includes(
      REROUTE_SERVICES_CAPABILITY,
    )
      ? changedServices(current.yaml, rendered)
      : null;
    if (only?.length === 0) return "unchanged";
    const r = await conn.reroute({
      slug: deployKey,
      composeYaml: rendered,
      env,
      mounts,
      network: deployNetwork(project),
      composeUpArgs: parseComposeUpArgs(project.composeUpArgs),
      ...(only ? { services: only } : {}),
    });
    if (!r.ok)
      throw new Error(
        explainNetworkError(
          composeFailureLine(r.error || "agent failed to reroute the stack"),
        ),
      );
    if (project.clusterId)
      offerReroutedBundle(
        appId,
        rendered,
        name,
        useCompose && hasCompose ? null : project.build.port,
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
        `[deplo] ${id} was moved but could not be put on its new network: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  });
}
