import "server-only";

import { acmeAuthority, withAcmeAuthority } from "../../deploy/acme-authority";
import {
  TRAEFIK_IMAGE,
  withEcdsaKeys,
  withTemporaryRedirect,
  withTraefikImage,
} from "../../deploy/traefik-stack";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  applyTraefikConfig,
  fetchHostInfo,
  withTraefikStackLock,
} from "../../infra/agent-client/host-ops";
import { agentBehind } from "../../version";
import { recordActivity } from "../activity";
import { instanceFrozen } from "../deplo-move/freeze";
import { fleetAgentVersion } from "../developer-mode/agent-build";
import { getServerById } from "./roster";
import { activityText } from "../../i18n/activity-text";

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

/** Moves a server's Traefik to TRAEFIK_IMAGE, ECDSA keys, a temporary redirect and this Deplo's authority, in one restart. Run on every link. */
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

async function agentVersionOn(serverId: string): Promise<string> {
  const conn = await connectAgent(serverId);
  try {
    return (await conn.hello()).agentVersion;
  } finally {
    conn.close();
  }
}

async function reconcile(serverId: string): Promise<void> {
  if (await instanceFrozen()) return;
  const server = await getServerById(serverId);
  if (!server || server.importOnly) return;

  // An agent about to update restarts, and would cut the proxy's move halfway: its link after the update brings it.
  if (agentBehind(await agentVersionOn(serverId), await fleetAgentVersion()))
    return;

  const authority = acmeAuthority();
  let imaged = false;
  let keyed = false;
  let redirected = false;
  let pointed = false;
  const res = await withTraefikStackLock(serverId, async () => {
    // Empty: Deplo did not install this server's Traefik, so it is not Deplo's to change.
    const yaml = (await fetchHostInfo(serverId)).traefikComposeYaml;
    if (!yaml) return null;
    let next = yaml;
    const step = (change: string | null) => {
      if (change === null) return false;
      next = change;
      return true;
    };
    imaged = step(withTraefikImage(next));
    keyed = step(withEcdsaKeys(next));
    redirected = step(withTemporaryRedirect(next));
    pointed = step(withAcmeAuthority(next, authority));
    return imaged || keyed || redirected || pointed
      ? applyTraefikConfig(serverId, { composeYaml: next })
      : null;
  });
  if (!res) return;
  const pinned = imaged || keyed || redirected;
  const version = TRAEFIK_IMAGE.slice(TRAEFIK_IMAGE.indexOf(":") + 1);
  if (pinned && res.ok)
    await recordActivity(
      "server",
      imaged
        ? activityText("servers.traefikUpdated", {
            server: server.name,
            version,
          })
        : keyed
          ? activityText("servers.traefikKeys", { server: server.name })
          : activityText("servers.traefikRedirect", { server: server.name }),
      "Deplo",
    );
  // Once per process: it is retried on every link, and the trail needs it once.
  if (pinned && !res.ok && !pin.reported.has(serverId)) {
    pin.reported.add(serverId);
    await recordActivity(
      "server",
      activityText("servers.traefikFailed", {
        server: server.name,
        version,
        error: res.error || "none",
      }),
      "Deplo",
    );
  }
  if (!pointed) return;
  const who = authority.directory ?? "Let's Encrypt";
  await recordActivity(
    "server",
    res.ok
      ? activityText("servers.proxyAuthority", {
          server: server.name,
          authority: who,
        })
      : activityText("servers.proxyAuthorityFailed", {
          server: server.name,
          authority: who,
          error: res.error || "none",
        }),
    "Deplo",
  );
}
