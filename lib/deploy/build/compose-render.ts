import { overlayTraefikLabels, type TraefikLabel } from "../traefik-overrides";
import { appTraefikOverrides } from "../../data/apps/traefik-labels";
import "server-only";

import { basicAuthUsersValue } from "../../data/basic-auth";
import type { RoutableDomain } from "../../data/domains/routes";
import { mountOptions } from "../../apps/volume-model";
import type { App } from "../../types/app";
import type {
  HealthCheck,
  MountPropagation,
  ResourceLimits,
} from "../../types/container";
import type { DeploymentEnvironment } from "../../types/deployment";
import { hostVolumeName, volumeKey } from "../../utils";
import { escapeComposeDollars } from "../compose-stack/compose-read";
import { stackFilesDir } from "../deploy-key";
import { certResolver } from "../domains";
import {
  healthCheckToComposeKeys,
  probeEverySecondWhileStarting,
  renderHealthCheckYaml,
  renderYamlKeys,
} from "../health-check";
import { STAND_IN_LABEL, standInName, type OverlapStacks } from "../overlap";
import { replicasRefusal } from "../replicas";
import { userError } from "../../i18n/user-error";
import {
  agentProbeMount,
  portProbeHealthCheck,
  runsAgentProbe,
} from "../port-probe";
import { deployNetwork } from "../network";
import { PROBE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { serverSupports } from "../../infra/agent-client/preflight";
import { defaultLogging, renderResourceLimitsYaml } from "../resources";
import { traefikRouterLabels } from "../routing";
import { appEnv, type PreviewEnvContext } from "./deploy-env";
import {
  appAddresses,
  portHost,
  portsNeedAddress,
} from "../../data/ip-pool/binding";

export type RenderComposeOptions = Parameters<typeof renderCompose>[0];

export function renderOverlapStacks(opts: RenderComposeOptions): {
  live: string;
  standIn: string;
} {
  const healthCheckKeys = overlapHealthCheck(opts);
  const live = renderCompose({ ...opts, healthCheckKeys });
  const standIn = renderCompose({
    ...opts,
    healthCheckKeys,
    serviceName: standInName(opts.name),
    aliases: [opts.name],
    extraLabels: [STAND_IN_LABEL],
  });
  return { live, standIn };
}

// The proxy skips a container until it is healthy, so the new version gets traffic only once it listens.
function overlapHealthCheck(
  opts: RenderComposeOptions,
): Record<string, unknown> | null {
  const own =
    opts.healthCheckKeys ??
    (healthCheckToComposeKeys(opts.healthCheck).healthcheck as
      Record<string, unknown> | undefined);
  const hc = own
    ? { ...own }
    : opts.routes.length > 0
      ? portProbeHealthCheck(opts.port, opts.agentProbe)
      : null;
  if (!hc) return null;
  const svc = { healthcheck: hc };
  probeEverySecondWhileStarting(svc);
  return svc.healthcheck;
}

export function renderCompose(opts: {
  traefikLabels?: TraefikLabel[];
  /** Hosting: a name that belongs to another App or team stops the render. */
  ownNamesOnly?: boolean;
  // The compose service and container, when it is not `name` (the stand-in of an overlap deploy).
  serviceName?: string;
  aliases?: string[];
  extraLabels?: string[];
  // More than one copy: no fixed container name, and Compose starts that many.
  replicas?: number;
  // Keep each visitor on one copy; only honoured with more than one.
  stickySessions?: boolean;
  name: string;
  image: string;
  port: number;
  appId: string;
  network: string;
  deployKey: string;
  trackingId?: string;
  routes: RoutableDomain[];
  env: Record<string, string>;
  volumes?: {
    type?: "named" | "app" | "host";
    name: string;
    projectPath?: string;
    hostPath?: string;
    mountPath: string;
    readOnly?: boolean;
    propagation?: MountPropagation;
  }[];
  ports?: string[];
  healthCheck?: HealthCheck | null;
  healthCheckKeys?: Record<string, unknown> | null;
  // The server's agent says Hello `deploy.probe`: the port probe is its binary, not the image's shell.
  agentProbe?: boolean;
  injectPort?: boolean;
  basicAuthUsers?: string;
  resources?: ResourceLimits | null;
  resourceKeys?: Record<string, unknown> | null;
}): string {
  const { name, image, port, appId, deployKey, routes } = opts;
  const trackingId = opts.trackingId ?? appId;
  const injectPort = opts.injectPort ?? true;
  const vols = opts.volumes ?? [];
  const namedVols = vols.filter((v) => v.type !== "host" && v.type !== "app");
  const filesDir = stackFilesDir(deployKey);
  const env = injectPort
    ? { PORT: String(port), ...opts.env }
    : { ...opts.env };
  const labels = [
    ...traefikRouterLabels({
      baseKey: name,
      routes,
      defaultPort: port,
      certResolver: certResolver(),
      dockerNetwork: opts.network,
      sticky: opts.stickySessions === true && (opts.replicas ?? 1) > 1,
      ...(opts.basicAuthUsers
        ? {
            basicAuth: {
              name: `${name}-basicauth`,
              users: opts.basicAuthUsers,
            },
          }
        : {}),
    }),
    "deplo.managed=true",
    `deplo.project=${trackingId}`,
    `deplo.slug=${deployKey}`,
    ...(trackingId === appId ? [] : [`deplo.app=${appId}`]),
    ...(opts.extraLabels ?? []),
  ];
  if (
    opts.traefikLabels?.length &&
    !labels.some((label) => label.startsWith("traefik.docker.network="))
  )
    labels.push(`traefik.docker.network=${opts.network}`);
  const labelsYaml = overlayTraefikLabels(
    labels,
    opts.traefikLabels ?? [],
    opts.ownNamesOnly,
  )
    .map((l) => `      - ${JSON.stringify(l)}`)
    .join("\n");
  const envYaml = Object.keys(env).length
    ? "    environment:\n" +
      Object.entries(env)
        .map(
          ([k, v]) => `      ${k}: ${escapeComposeDollars(JSON.stringify(v))}`,
        )
        .join("\n") +
      "\n"
    : "";
  const volLines = [
    ...vols.map((v) => {
      const source =
        v.type === "host"
          ? v.hostPath
          : v.type === "app"
            ? `${filesDir}/${v.projectPath}`
            : volumeKey(deployKey, v.name);
      return `${source}:${v.mountPath}${mountOptions(v)}`;
    }),
    ...(runsAgentProbe(opts.healthCheckKeys) ? [agentProbeMount()] : []),
  ];
  // Exactly "" when the app has none, so the stack stays byte-identical (the reroute contract).
  const appVolsYaml = volLines.length
    ? "    volumes:\n" + volLines.map((l) => `      - ${l}`).join("\n") + "\n"
    : "";
  const portsYaml = (opts.ports ?? []).length
    ? "    ports:\n" +
      opts.ports!.map((p) => `      - ${JSON.stringify(p)}`).join("\n") +
      "\n"
    : "";
  const topVolsYaml = namedVols.length
    ? "\nvolumes:\n" +
      namedVols
        .map(
          (v) =>
            `  ${volumeKey(deployKey, v.name)}:\n    name: ${hostVolumeName(deployKey, v.name)}`,
        )
        .join("\n") +
      "\n"
    : "";
  const resourcesYaml =
    (opts.resourceKeys
      ? renderYamlKeys(opts.resourceKeys, 4)
      : renderResourceLimitsYaml(opts.resources, 4)) +
    renderYamlKeys({ logging: defaultLogging() }, 4);
  const healthYaml = opts.healthCheckKeys
    ? renderYamlKeys({ healthcheck: opts.healthCheckKeys }, 4)
    : renderHealthCheckYaml(opts.healthCheck, 4);

  const service = opts.serviceName ?? name;
  const replicas = opts.replicas ?? 1;
  const identityYaml =
    replicas > 1
      ? `    restart: unless-stopped\n    deploy:\n      replicas: ${replicas}\n`
      : `    container_name: ${service}\n    restart: unless-stopped\n`;
  const networksYaml = opts.aliases?.length
    ? "    networks:\n      deplo:\n        aliases:\n" +
      opts.aliases.map((a) => `          - ${a}`).join("\n") +
      "\n"
    : "    networks:\n      - deplo\n";

  return `# Generated by Deplo  ${deployKey}
services:
  ${service}:
    image: ${image}
${identityYaml}${networksYaml}${resourcesYaml}${healthYaml}${portsYaml}${envYaml}${appVolsYaml}    labels:
${labelsYaml}

networks:
  deplo:
    name: ${opts.network}
    external: true
${topVolsYaml}`;
}

export function portMappings(
  ports: App["ports"],
  address?: string | null,
): string[] {
  const on = address ? `${portHost(address)}:` : "";
  return (ports ?? []).map(
    (p) =>
      `${on}${p.published}:${p.target}${p.protocol === "udp" ? "/udp" : ""}`,
  );
}

/** Ports as rendered, moved onto the App's address now: off every address when it holds none and needs one. */
export function rebindPortMappings(
  rendered: string[],
  address: string | null,
  needsAddress: boolean,
): string[] {
  if (!address && needsAddress) return [];
  const on = address ? `${portHost(address)}:` : "";
  return rendered.map((p) => {
    const [, ports] =
      /^(?:\[[^\]]+\]|[^:[\]]+):(\d+:\d+(?:\/udp)?)$/.exec(p) ?? [];
    return ports ? `${on}${ports}` : address ? `${on}${p}` : p;
  });
}

export async function renderDeployStack(opts: {
  project: App;
  name: string;
  deployKey: string;
  trackingId: string;
  environment: DeploymentEnvironment;
  preview: PreviewEnvContext | null;
  previewPort: number | null;
  routes: RoutableDomain[];
  image: string;
  // The server this render runs on: its agent decides how the port probe runs.
  serverId: string;
}): Promise<{
  composeYaml: string;
  env: Record<string, string>;
  // A single image's agent request carries only build input: what runs is in composeYaml.
  buildEnv: Record<string, string>;
  network: string;
  overlap: OverlapStacks;
}> {
  const { project, preview, deployKey } = opts;
  const [env, buildEnv] = await Promise.all([
    appEnv(project.id, opts.environment, { preview }),
    appEnv(project.id, opts.environment, { preview, forBuild: true }),
  ]);
  const basicAuthUsers = await basicAuthUsersValue(project.id);
  const network = deployNetwork(project, preview ? deployKey : null);
  const ports = preview ? [] : (project.ports ?? []);
  const portAddress = ports.length
    ? ((await appAddresses(project))[0] ?? null)
    : null;
  // A port with no address of the team's may be closed, and stays saved (decision 2026-12-26).
  const published =
    portAddress || ports.length === 0 || !(await portsNeedAddress(project))
      ? portMappings(ports, portAddress)
      : [];
  const replicas = preview ? 1 : project.replicas;
  if (replicasRefusal(project, preview ? 1 : project.replicas))
    throw userError("apps.replicas.keepsData");
  const stackOpts: RenderComposeOptions = {
    ...(await appTraefikOverrides(project.id, Boolean(preview))),
    name: opts.name,
    image: opts.image,
    port: opts.previewPort ?? project.build.port,
    appId: project.id,
    deployKey,
    trackingId: opts.trackingId,
    network,
    routes: opts.routes,
    env,
    basicAuthUsers,
    // A prebuilt image is deployed as-is: injecting PORT would override the address its author baked in.
    injectPort: project.source !== "docker-image",
    volumes: project.volumes ?? [],
    ports: published,
    resources: project.resources,
    healthCheck: project.healthCheck,
    agentProbe: await serverSupports(opts.serverId, PROBE_CAPABILITY),
    replicas,
    stickySessions: project.stickySessions,
  };
  return {
    composeYaml: renderCompose(stackOpts),
    env,
    buildEnv,
    network,
    overlap: { ...renderOverlapStacks(stackOpts), ports, replicas },
  };
}
