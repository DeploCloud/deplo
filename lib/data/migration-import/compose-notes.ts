import "server-only";

import yaml from "../../yaml";

import { canExposePorts, canMountHostVolumes } from "../../membership";
import { composePublishesPorts } from "../../deploy/compose-lint/host-ports";
import {
  FOREIGN_NETWORK,
  FOREIGN_VOLUME,
  HOST_BIND,
  HOST_BUILD,
  composeHostReach,
  composeUsesExternalMerge,
} from "../../deploy/compose-lint/host-privileges";
import { servicesOf } from "../../deploy/compose-lint/document";
import { lintCompose } from "../../deploy/compose-lint/lint";
import { deploImageMessage, serviceDeploImage } from "../../deploy/deplo-image";
import {
  composeClaimsReservedName,
  composeInterpolatedHostname,
  interpolatedHostnameMessage,
} from "../../deploy/compose-lint/networks";
import { sourceClient } from "../../migration/source";
import type { SourceCredential } from "../../migration/source";
import type { SourcePlatformShape } from "../../migration/map/source-platform";
import { lines, reportText } from "../../migration/report-text";

export function composePlatform(
  c: SourceCredential,
  svc: { kind: string; id: string },
): SourcePlatformShape {
  const src = sourceClient(c);
  return { name: src.displayName, networks: src.platformNetworks(svc) };
}

export function composeServiceCount(compose: string): number | null {
  let doc: unknown;
  try {
    doc = yaml.load(compose);
  } catch {
    return null;
  }
  if (!doc || typeof doc !== "object") return 0;
  const services = (doc as { services?: unknown }).services;
  return services && typeof services === "object" && !Array.isArray(services)
    ? Object.keys(services as Record<string, unknown>).length
    : 0;
}

export function composeAdvice(compose: string): string[] {
  return lintCompose(compose)
    .filter(
      (d) =>
        d.rule === "reserved-service-name" ||
        d.rule === "network-aliases-dropped" ||
        d.rule === "network-mode-host" ||
        d.rule === "network-mode-conflict" ||
        d.rule === "foreign-network",
    )
    .map((d) => d.message);
}

const REACH: Record<string, string> = {
  [HOST_BIND]: "folder",
  [FOREIGN_VOLUME]: "volume",
  [HOST_BUILD]: "build",
  [FOREIGN_NETWORK]: "network",
};

// composeHostReach's own phrases by name, or the compose keys it found.
const reachOf = (found: string) => ({
  what: REACH[found] ?? "keys",
  keys: found,
});

export function composeBlockers(
  compose: string,
  grants: { mayMountHost: boolean; mayExposePorts: boolean },
): string[] {
  const out: string[] = [];
  const merge = composeUsesExternalMerge(compose);
  if (merge) out.push(reportText("compose.loadsFile", { key: merge }));
  const reserved = composeClaimsReservedName(compose);
  if (reserved)
    out.push(reportText("compose.reservedName", { name: reserved }));
  const filled = composeInterpolatedHostname(compose);
  if (filled) out.push(interpolatedHostnameMessage(filled));
  const named = serviceDeploImage(servicesOf(compose) ?? {});
  if (named)
    out.push(
      deploImageMessage(
        named.image,
        named.claim,
        `Service \`${named.service}\``,
      ),
    );
  if (!grants.mayExposePorts && composePublishesPorts(compose))
    out.push(reportText("compose.needsPorts"));
  const reach = grants.mayMountHost ? [] : composeHostReach(compose);
  out.push(...reach.map((r) => reportText("compose.needsServer", reachOf(r))));
  return out;
}

export async function composeGrantRefusal(
  compose: string,
  name: string,
): Promise<string | null> {
  const reach = composeHostReach(compose);
  if (reach.length > 0 && !(await canMountHostVolumes()))
    return lines(
      ...reach.map((r) =>
        reportText("compose.serverRefused", { name, ...reachOf(r) }),
      ),
    );
  if (composePublishesPorts(compose) && !(await canExposePorts()))
    return reportText("compose.portsRefused", { name });
  return null;
}
