import {
  traefikLabelsFrom,
  customLabelPort,
  overlayTraefikLabels,
  validateTraefikLabels,
  type TraefikLabel,
} from "../traefik-overrides";
import { labelEntries } from "../compose-lint/traefik-labels";
import {
  composeTakesTenantNetwork,
  inheritExtendedHostnames,
} from "../compose-lint/networks";
import "server-only";

import yaml from "../../yaml";

import { keepAuthoredEnvText } from "../compose-lint/document";
import {
  builtServiceImage,
  isSourceBuiltImage,
  nameBuiltImages,
  serviceDeploImage,
} from "../deplo-image";
import { mergeLogLimit, mergeResourceLimits } from "../resources";
import { bindServicePorts } from "./port-binding";
import {
  probeEverySecondWhileStarting,
  supportsHealthStartInterval,
} from "../health-check";
import {
  injectAppVolumes,
  keepWinningAccessMode,
  rewriteAppVolumes,
} from "./app-volumes";
import { swappableEnvFile } from "../build/source-compose";
import { wireDomainRoutes } from "./domain-routers";
import {
  assertHostnameIsWritten,
  assertNetworkModeIsNotANetwork,
  collapseOntoStackNetwork,
  dropSharedBridgeMode,
  createAppWiring,
  joinEveryService,
} from "./stack-network";
import {
  deploLabels,
  mergeBuildLabels,
  mergeEnvironment,
  mergeLabels,
  takeTraefikLabels,
} from "./service-stamp";
import { ignoredTraefikMessage } from "../compose-lint/traefik-labels";
import { composeReplicasConflicts } from "../replicas";
import { userError } from "../../i18n/user-error";
import {
  probeRoutedServices,
  stackOverlapBlocker,
  stackReplicas,
} from "./stand-in";
import type { App, ComposeDoc, ComposeStackInput } from "./types";
import { messageOf } from "../../utils";

function readComposeKeepingEnvText(compose: string): string {
  try {
    const doc = yaml.parseDocument(compose);
    if (doc.errors.length > 0) return compose;
    return keepAuthoredEnvText(doc) ? String(doc) : compose;
  } catch {
    return compose;
  }
}

export function buildComposeStack(input: ComposeStackInput): string {
  const { compose, name, deployKey, appId } = input;
  const trackingId = input.trackingId ?? appId;
  const envKeys = input.envKeys ?? [];
  const basicAuth = input.basicAuthUsers
    ? { name: `${name}-basicauth`, users: input.basicAuthUsers }
    : undefined;

  let doc: ComposeDoc;
  try {
    doc = (yaml.load(readComposeKeepingEnvText(compose)) as ComposeDoc) ?? {};
  } catch (e) {
    throw userError("deploy.compose.invalid", {
      error: messageOf(e),
    });
  }
  if (!doc.services || typeof doc.services !== "object") {
    throw userError("deploy.compose.noServices");
  }

  if (composeReplicasConflicts(compose).length > 0)
    throw userError("apps.replicas.keepsData");

  delete doc.version;

  // No prototype: a stored service name like `__proto__` must never resolve to Object.prototype.
  const services: Record<string, App> = Object.assign(
    Object.create(null),
    doc.services,
  );
  doc.services = services;
  inheritExtendedHostnames(services);
  dropSharedBridgeMode(services);
  const named = serviceDeploImage(services);
  if (named)
    throw userError(
      named.claim === "deplo"
        ? "apps.compose.deploNamespace"
        : "apps.compose.deploVariable",
      { service: named.service, image: named.image },
    );
  const swap = swappableEnvFile(services);
  if (swap) throw userError("apps.compose.swappableEnvFile", { ...swap });
  // A build tags no name another App or database could run.
  nameBuiltImages(services, (service, image) =>
    isSourceBuiltImage(image, deployKey, service)
      ? image
      : builtServiceImage(deployKey, service, image),
  );

  // Stamped on EVERY service, or sidecars are invisible to the container count, console and teardown.
  const tracking = [
    ...deploLabels(trackingId, deployKey),
    ...(trackingId === appId ? [] : [`deplo.app=${appId}`]),
  ];
  // Off by default: an image's own `traefik.*` labels ride in, and Traefik reads the container.
  const containerLabels = [...tracking, "traefik.enable=false"];
  const startInterval = supportsHealthStartInterval(input.dockerVersion);
  const ownMiddlewares = new Map<string, string[]>();
  const customLabels = new Map<string, TraefikLabel[]>();
  for (const [serviceName, svc] of Object.entries(services)) {
    if (svc && typeof svc === "object") {
      assertNetworkModeIsNotANetwork(serviceName, (svc as App).network_mode);
      assertHostnameIsWritten(serviceName, (svc as App).hostname);
      delete (svc as App).container_name;
      // `up --watch` would copy the folders it names off the server, wherever they are.
      delete (svc as App).develop;
      if (input.stripPublishedPorts) delete (svc as App).ports;
      else if (input.portBinding && (svc as App).ports != null)
        (svc as App).ports = bindServicePorts(
          serviceName,
          (svc as App).ports,
          input.portBinding,
        );
      keepWinningAccessMode(svc as App);
      if (input.filesDir) rewriteAppVolumes(svc as App, input.filesDir);
      if (input.allowTraefikLabels) {
        const labels = validateTraefikLabels(traefikLabelsFrom(svc.labels));
        customLabels.set(serviceName, labels);
        svc.labels = labelEntries(svc.labels)
          .filter(([key]) => !key.trim().toLowerCase().startsWith("traefik."))
          .map(([key, value]) =>
            value === undefined ? key : `${key}=${value}`,
          );
      }
      const traefik = takeTraefikLabels(svc as App, trackingId);
      ownMiddlewares.set(
        serviceName,
        input.allowTraefikLabels
          ? [
              ...new Set(
                (customLabels.get(serviceName) ?? []).flatMap(({ key }) => {
                  const match = /^traefik\.http\.middlewares\.([^.]+)\./.exec(
                    key,
                  );
                  return match ? [match[1]] : [];
                }),
              ),
            ]
          : traefik.middlewares,
      );
      if (traefik.ignored.length > 0)
        input.onWarn?.(ignoredTraefikMessage(serviceName, traefik.ignored));
      mergeLabels(svc as App, containerLabels, true);
      mergeBuildLabels(svc as App, serviceName, tracking);
      mergeEnvironment(svc as App, envKeys);
      mergeResourceLimits(svc as App, input.resources);
      mergeLogLimit(svc as App);
      if (startInterval) probeEverySecondWhileStarting(svc as App);
    }
  }

  const wireApp = createAppWiring(services);
  const routedPorts = wireDomainRoutes({
    services,
    input,
    basicAuth,
    wireApp,
    ownMiddlewares,
  });
  for (const [service, labels] of customLabels) {
    if (!labels.length) continue;
    const svc = services[service];
    svc.labels = overlayTraefikLabels(
      [...(svc.labels as string[]), `traefik.docker.network=${input.network}`],
      labels,
      input.ownNamesOnly,
    );
    if (
      !(svc.labels as string[]).some((label) =>
        /^traefik\.enable=true$/i.test(label),
      )
    )
      continue;
    if (!wireApp(service))
      throw userError("deploy.compose.cannotJoinProxy", { service });
    // Hand-written labels route it on the port they name.
    const own = customLabelPort(labels);
    if (own !== null) routedPorts.set(service, own);
  }
  const taken = input.ownNamesOnly && composeTakesTenantNetwork(doc, name);
  if (taken) throw userError("deploy.network.tenantName", { key: taken });
  joinEveryService({ doc, services, input, wireApp });
  collapseOntoStackNetwork(doc, services, input.network);

  injectAppVolumes(doc, services, input);

  // A stack with replicas starts beside the live one, so its routed services wait for a health check.
  if (
    startInterval &&
    stackReplicas(compose) > 1 &&
    stackOverlapBlocker(compose, doc, input.volumes) === null
  )
    probeRoutedServices(services, routedPorts, input.agentProbe);

  const body = yaml.dump(doc, { lineWidth: -1, noRefs: true });
  return `# Generated by Deplo  ${deployKey}\n${body}`;
}
