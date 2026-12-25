import "server-only";

import { acmeAuthority, withAcmeAuthority } from "../../deploy/acme-authority";
import {
  TRAEFIK_IMAGE,
  withEcdsaKeys,
  withTraefikImage,
} from "../../deploy/traefik-stack";
import {
  applyTraefikConfig,
  fetchHostInfo,
  withTraefikStackLock,
} from "../../infra/agent-client/host-ops";
import { recordActivity } from "../activity";
import { instanceFrozen } from "../deplo-move/freeze";
import { getServerById } from "./roster";
import { brandName } from "../../branding/current";

interface Pin {
  running: Map<string, Promise<void>>;
  reported: Set<string>;
}

const KEY = Symbol.for("deplo.traefik-pin");
const g = globalThis as unknown as { [KEY]?: Pin };
const pin: Pin = (g[KEY] ??= {
  running: new Map(),
  reported: new Set(),
});

/** Moves a server's Traefik to TRAEFIK_IMAGE, ECDSA keys and this Deplo's authority, in one restart. Run on every link. */
export function bringTraefikToPin(serverId: string): Promise<void> {
  const running = pin.running.get(serverId);
  if (running) return running;
  const run = reconcile(serverId)
    .catch((e) =>
      console.error(`[deplo] Traefik update on ${serverId} failed:`, e),
    )
    .finally(() => pin.running.delete(serverId));
  pin.running.set(serverId, run);
  return run;
}

async function reconcile(serverId: string): Promise<void> {
  if (await instanceFrozen()) return;
  const server = await getServerById(serverId);
  if (!server || server.importOnly) return;

  const authority = acmeAuthority();
  let imaged = false;
  let pinned = false;
  let pointed = false;
  const res = await withTraefikStackLock(serverId, async () => {
    // Empty: Deplo did not install this server's Traefik, so it is not Deplo's to change.
    const yaml = (await fetchHostInfo(serverId)).traefikComposeYaml;
    if (!yaml) return null;
    const image = withTraefikImage(yaml);
    const keyed = withEcdsaKeys(image ?? yaml) ?? image;
    const next = withAcmeAuthority(keyed ?? yaml, authority) ?? keyed;
    imaged = image !== null;
    pinned = keyed !== null;
    pointed = next !== keyed;
    return next ? applyTraefikConfig(serverId, { composeYaml: next }) : null;
  });
  if (!res) return;
  const version = TRAEFIK_IMAGE.slice(TRAEFIK_IMAGE.indexOf(":") + 1);
  if (pinned && res.ok)
    await recordActivity(
      "server",
      imaged
        ? `Updated Traefik on ${server.name} to ${version}`
        : `Traefik on ${server.name} now asks for ECDSA certificates, which cost its server far less per new connection`,
      "Deplo",
    );
  // Once per process: it is retried on every link, and the trail needs it once.
  if (pinned && !res.ok && !pin.reported.has(serverId)) {
    pin.reported.add(serverId);
    await recordActivity(
      "server",
      `Could not update Traefik on ${server.name} to ${version}: ${res.error || "it did not restart"}. ${brandName()} retries when the server reconnects.`,
      "Deplo",
    );
  }
  if (!pointed) return;
  const who = authority.directory ?? "Let's Encrypt";
  await recordActivity(
    "server",
    res.ok
      ? `The proxy on ${server.name} now gets its certificates from ${who}`
      : `Could not point the proxy on ${server.name} at ${who}: ${res.error || "it did not restart"}. ${brandName()} retries when the server reconnects.`,
    "Deplo",
  );
}
