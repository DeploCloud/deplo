import { appTraefikOverrides } from "../../data/apps/traefik-labels";
import "server-only";

import { basicAuthUsersValue } from "../../data/basic-auth";
import { portBindingFor } from "../../data/ip-pool/binding";
import type { RoutableDomain } from "../../data/domains/routes";
import { namesTakenOnNetwork } from "../../data/name-clash";
import { getServerById } from "../../data/servers/roster";
import { nowIso } from "../../ids";
import {
  agentPreflight,
  serverSupports,
} from "../../infra/agent-client/preflight";
import { PROBE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { serverErrorText } from "../../infra/server-health";
import type { ResourceLimits, VolumeMount } from "../../types/container";
import type { DeploymentEnvironment } from "../../types/deployment";
import { buildComposeStack } from "../compose-stack/render";
import { stackFilesDir } from "../deploy-key";
import { deployNetwork } from "../network";
import type { AgentBuildPlan } from "../agent-deploy-request";
import {
  standInStack,
  stackOverlapBlocker,
  stackReplicas,
} from "../compose-stack/stand-in";
import type { ComposeDoc } from "../compose-stack/types";
import type { OverlapStacks } from "../overlap";
import {
  REPLICAS_AGENT_MESSAGE,
  REPLICAS_CAPABILITY,
  scaleConflicts,
} from "../replicas";
import yaml from "../../yaml";
import { userError } from "../../i18n/user-error";
import { detectDefaultApp } from "../compose-lint/routing";
import {
  recordSourceCompose,
  routeDomainsToService,
} from "../../data/apps/build-outcome";
import { tryAgent } from "./build-attempt";
import { readyCheckFor } from "./ready-check";
import {
  anchorSourcePaths,
  prepareSourceCompose,
  sourceComposeDir,
} from "./source-compose";
import { appEnv, appEnvKeys, type PreviewEnvContext } from "./deploy-env";
import { log, type DeployTarget } from "./deployment-state";
import { messageOf } from "../../utils";
import {
  afterDeployReady,
  commitOutcome,
  holdIfSuspended,
  settleMove,
} from "./deploy-outcome";

interface ComposeStackApp {
  id: string;
  teamId: string;
  environmentId?: string | null;
  serverId: string;
  name: string;
  slug: string;
  compose: string | null;
  composeUpArgs?: string | null;
  stickySessions?: boolean;
  mounts?: { filePath: string; content: string }[] | null;
  resources?: ResourceLimits | null;
  volumes?: VolumeMount[] | null;
}

interface ComposeStackOpts {
  depId: string;
  // Set for a stack read from the app's own source: its paths live in the agent's working copy.
  sourceDir?: string;
  project: ComposeStackApp;
  name: string;
  deployKey: string;
  trackingId: string;
  target: DeployTarget;
  preview: PreviewEnvContext | null;
  domain: string;
  domains: string[];
  domainRoutes: RoutableDomain[];
  environment: DeploymentEnvironment;
  started: number;
  forceRecreate: boolean;
  pullBase?: boolean;
}

export function composeFilesDir(deployKey: string): string {
  return stackFilesDir(deployKey);
}

export async function takenNamesForApp(
  project: { teamId: string; environmentId?: string | null; serverId: string },
  appId: string,
): Promise<string[]> {
  return [
    ...(await namesTakenOnNetwork(
      {
        teamId: project.teamId,
        environmentId: project.environmentId ?? null,
        serverId: project.serverId,
      },
      appId,
    )),
  ];
}

async function prepareComposeStack(
  opts: ComposeStackOpts & { serverId: string },
): Promise<{
  stackYaml: string;
  filesDir: string;
  // Set when the stack asks for replicas and every service of it can run twice.
  overlap?: OverlapStacks;
}> {
  const { project, name, deployKey, trackingId, domainRoutes } = opts;
  // The YAML's own rule, held against the extra flags too: `--scale` is replicas by another door.
  if (scaleConflicts(project.compose, project.composeUpArgs).length > 0)
    throw userError("apps.replicas.keepsData");

  const filesDir = opts.sourceDir ?? composeFilesDir(deployKey);
  const basicAuthUsers = await basicAuthUsersValue(project.id);
  const envKeys = await appEnvKeys(project.id, opts.environment, {
    preview: opts.preview,
  });
  const takenNames = await takenNamesForApp(project, project.id);
  const stackYaml = buildComposeStack({
    ...(await appTraefikOverrides(project.id, Boolean(opts.preview))),
    // The repository's YAML is anyone-who-can-push's: its traefik labels never route.
    ...(opts.sourceDir ? { allowTraefikLabels: false } : {}),
    compose: opts.sourceDir
      ? anchorSourcePaths(project.compose ?? "", opts.sourceDir)
      : (project.compose ?? ""),
    name,
    deployKey,
    takenNames,
    onWarn: (message) => log(opts.depId, "warn", message),
    stripPublishedPorts: Boolean(opts.preview),
    appId: project.id,
    trackingId,
    domainRoutes,
    filesDir,
    basicAuthUsers,
    envKeys,
    stickySessions: project.stickySessions,
    resources: project.resources,
    portBinding: await portBindingFor(project),
    volumes: project.volumes,
    network: deployNetwork(project, opts.preview ? deployKey : null),
    dockerVersion: (await getServerById(opts.serverId))?.dockerVersion,
    agentProbe: await serverSupports(opts.serverId, PROBE_CAPABILITY),
  });
  return {
    stackYaml,
    filesDir,
    overlap: stackOverlap(opts.depId, project, stackYaml, takenNames),
  };
}

// https://deplo.build/docs/guides/configure/resources-and-replicas#run-several-replicas
function stackOverlap(
  depId: string,
  project: ComposeStackApp,
  stackYaml: string,
  takenNames: string[],
): OverlapStacks | undefined {
  const replicas = stackReplicas(project.compose);
  if (replicas <= 1) return undefined;
  const blocker = stackOverlapBlocker(
    project.compose ?? "",
    (yaml.load(stackYaml) as ComposeDoc) ?? {},
    project.volumes,
    takenNames,
  );
  if (blocker) {
    log(depId, "info", blocker);
    return undefined;
  }
  return {
    live: stackYaml,
    standIn: standInStack(stackYaml),
    ports: [],
    replicas,
    stack: true,
  };
}

// `failure` is logged only when nothing else said why: the agent's own reason is already in the log.
async function finishComposeStack(
  opts: ComposeStackOpts & { serverId: string },
  running: boolean,
  failure: string | null = "Stack did not reach a running state",
): Promise<void> {
  const { depId, project, domain, environment, started, target } = opts;
  const buildDurationMs = Date.now() - started;
  const domainRoute = opts.domainRoutes.find((r) => r.name === domain);
  const url = domain
    ? `${domainRoute && !domainRoute.tls ? "http" : "https"}://${domain}`
    : "";
  if (running) {
    const applied = await commitOutcome(
      depId,
      target,
      { status: "ready", readyAt: nowIso(), buildDurationMs },
      {
        status: "active",
        ...(environment === "production" ? { productionUrl: url || null } : {}),
      },
    );
    if (applied) {
      log(
        depId,
        "success",
        url
          ? `Deployment ready at ${url}`
          : "Deployment ready (no domain - add one to route traffic)",
      );
      if (environment === "production") {
        await settleMove(depId, project.id, opts.serverId);
        await holdIfSuspended(depId, project.id);
      }
      afterDeployReady(depId, opts.serverId);
    }
  } else {
    if (
      await commitOutcome(
        depId,
        target,
        { status: "error", buildDurationMs },
        { status: "error" },
      )
    )
      if (failure) log(depId, "error", failure);
  }
}

export async function deployComposeStackViaAgent(
  opts: ComposeStackOpts & { serverId: string },
): Promise<void> {
  const { depId, project, deployKey, serverId } = opts;

  try {
    const hello = await agentPreflight(serverId);
    if (!hello.capabilities.includes("deploy.compose.multi")) {
      log(
        depId,
        "error",
        "This server's agent is too old to run multi-service compose stacks. " +
          "Update the agent (reissue the install command from the server's actions menu).",
      );
      await finishComposeStack(opts, false);
      return;
    }
    if (
      stackReplicas(project.compose) > 1 &&
      !hello.capabilities.includes(REPLICAS_CAPABILITY)
    ) {
      log(depId, "error", REPLICAS_AGENT_MESSAGE);
      await finishComposeStack(opts, false);
      return;
    }
  } catch (e) {
    log(
      depId,
      "error",
      `The server could not be reached: ${serverErrorText(e)}`,
    );
    await finishComposeStack(opts, false);
    return;
  }

  const { stackYaml, overlap } = await prepareComposeStack(opts);
  const env = await appEnv(project.id, opts.environment, {
    preview: opts.preview,
  });

  const agentProject = {
    id: project.id,
    deployKey,
    composeUpArgs: project.composeUpArgs ?? null,
  };
  const network = deployNetwork(project, opts.preview ? deployKey : null);
  const plan: AgentBuildPlan = {
    kind: "compose",
    mounts: opts.preview?.isFork ? [] : (project.mounts ?? []),
  };
  const ready = readyCheckFor({
    routes: opts.domainRoutes,
    stack: true,
    compose: project.compose,
  });
  const { outcome, error } = await tryAgent({
    overlap,
    depId,
    serverId,
    project: agentProject,
    imageRef: "",
    composeYaml: stackYaml,
    network,
    env,
    plan,
    readyTimeoutMs: 90_000,
    ready,
    forceRecreate: opts.forceRecreate,
  });
  await finishComposeStack(
    opts,
    outcome === "agent",
    error || outcome === "agent" ? null : undefined,
  );
}

// The second leg of a stack read from the source: the agent already read the file at this commit.
export async function deploySourceComposeStack(
  opts: ComposeStackOpts & {
    serverId: string;
    rawCompose: string;
    composeFile: string;
    source: Extract<AgentBuildPlan, { kind: "source-compose" }>["source"];
    subdir: string;
    tag: string;
  },
): Promise<{
  deployed: boolean;
  observedPort?: number;
  checkedPort?: number;
  service?: string;
}> {
  const { depId, project, deployKey, serverId } = opts;
  const hello = await agentPreflight(serverId).catch(() => null);
  if (hello && !hello.capabilities.includes("deploy.compose.source")) {
    await finishComposeStack(
      opts,
      false,
      "This server's agent is too old to deploy a Compose file from the app's source. " +
        "Update the agent (reissue the install command from the server's actions menu).",
    );
    return { deployed: false };
  }
  log(
    depId,
    "info",
    `Deploying ${opts.composeFile} from the repository as a stack`,
  );
  let stored: string;
  try {
    const prepared = prepareSourceCompose(opts.rawCompose, {
      deployKey,
      tag: opts.tag,
    });
    for (const note of prepared.notes) log(depId, "info", note);
    stored = prepared.yaml;
  } catch (e) {
    await finishComposeStack(opts, false, messageOf(e));
    return { deployed: false };
  }
  const primary = detectDefaultApp(stored);
  let routes = opts.domainRoutes;
  if (primary) {
    routes = routes.map((r) =>
      r.service
        ? r
        : { ...r, service: primary.service, port: r.port ?? primary.port },
    );
  } else if (routes.length > 0) {
    log(
      depId,
      "warn",
      "No service in the compose file lists a port (`ports:` or `expose:`), so its domain answers nothing. " +
        'Add `expose: ["3000"]` to the service that serves the app.',
    );
  }
  const stackOpts = {
    ...opts,
    project: { ...project, compose: stored },
    domainRoutes: routes,
    domains: routes.map((r) => r.name),
    sourceDir: sourceComposeDir(
      deployKey,
      opts.source.kind === "git" ? opts.subdir : "",
    ),
  };
  const { stackYaml, overlap } = await prepareComposeStack(stackOpts);
  const ready = readyCheckFor({ routes, stack: true, compose: stored });
  const env = await appEnv(project.id, opts.environment, {
    preview: opts.preview,
  });
  const network = deployNetwork(project, opts.preview ? deployKey : null);
  const plan: AgentBuildPlan = {
    kind: "source-compose",
    source: opts.source,
    composeFile: opts.composeFile,
  };
  const attempt = await tryAgent({
    overlap,
    depId,
    serverId,
    project: {
      id: project.id,
      deployKey,
      composeUpArgs: project.composeUpArgs ?? null,
    },
    imageRef: "",
    composeYaml: stackYaml,
    network,
    env,
    plan,
    forkPreview: Boolean(opts.preview?.isFork),
    ready,
    agentDeployId: `${depId}-stack`,
    forceRecreate: opts.forceRecreate,
    pullBase: opts.pullBase,
  });
  // Stored only once it runs: a stale stack here is what a later reroute would bring back.
  if (attempt.outcome === "agent" && !opts.preview) {
    await recordSourceCompose(project.id, stored);
    if (primary)
      await routeDomainsToService(project.id, primary.service, primary.port);
  }
  await finishComposeStack(
    stackOpts,
    attempt.outcome === "agent",
    attempt.error || attempt.outcome === "agent" ? null : undefined,
  );
  return {
    deployed: attempt.outcome === "agent",
    observedPort: attempt.observedPort,
    checkedPort: ready.port,
    service: ready.service || undefined,
  };
}
