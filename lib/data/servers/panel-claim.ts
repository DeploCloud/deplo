import "server-only";

import { connectAgent } from "../../infra/agent-client/connect";
import { PANEL_CLAIM_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { onAgentLink } from "../../infra/agent-link/registry";
import { messageOf } from "../../utils";
import { recordActivity } from "../activity";
import { instanceFrozen } from "../deplo-move/freeze";
import { getServerById } from "./roster";
import { bringTraefikToPin } from "./traefik-pin";
import { activityText } from "../../i18n/activity-text";

// A server belongs to this Deplo only: on every link it hears which certificate authority is this Deplo's, and sets
// aside what another Deplo left. https://deplo.build/docs/operations/servers/add-a-server

/** What another Deplo left on a server, as its agent said on its last link. */
export interface LeftByAnotherDeplo {
  setAsideAt: string;
  left: { kind: string; name: string; app: string }[];
}

interface Claims {
  off: (() => void) | null;
  running: Map<string, Promise<void>>;
  last: Map<string, LeftByAnotherDeplo>;
}

const KEY = Symbol.for("deplo.panel-claim");
const g = globalThis as unknown as { [KEY]?: Claims };
const claims: Claims = (g[KEY] ??= {
  off: null,
  running: new Map(),
  last: new Map(),
});

/** Claims each server when it links. Start it before the door opens. */
export function startPanelClaims(): void {
  if (claims.off) return;
  claims.off = onAgentLink((e) => {
    if (e.type !== "up") return;
    const claim = e.hello.capabilities.includes(PANEL_CLAIM_CAPABILITY);
    void claimServer(e.serverId, claim);
  });
}

const SHOWN_FOR_MS = 7 * 24 * 3600 * 1000;

/** Said for a week after it is set aside, and for as long as another Deplo's Apps remain. */
export function leftByAnotherDeplo(
  serverId: string,
  now = Date.now(),
): LeftByAnotherDeplo | null {
  const last = claims.last.get(serverId);
  if (!last) return null;
  const recent = now - Date.parse(last.setAsideAt) < SHOWN_FOR_MS;
  return last.left.length > 0 || recent ? last : null;
}

export function claimServer(serverId: string, claim = true): Promise<void> {
  // An agent that restarts links again before the run it cut has failed, so each link gets a run of its own.
  const run = (claims.running.get(serverId) ?? Promise.resolve())
    .then(() => reconcile(serverId, claim))
    .catch((e) =>
      console.error(`[deplo] claiming ${serverId} failed: ${messageOf(e)}`),
    )
    .finally(() => {
      if (claims.running.get(serverId) === run) claims.running.delete(serverId);
    });
  claims.running.set(serverId, run);
  return run;
}

async function reconcile(serverId: string, claim: boolean): Promise<void> {
  if (await instanceFrozen()) return;
  const server = await getServerById(serverId);
  if (!server || server.importOnly) return;
  if (claim) {
    const conn = await connectAgent(serverId);
    let r;
    try {
      r = await conn.claimServer({});
    } finally {
      conn.close();
    }
    if (r.restarting) {
      await recordActivity(
        "server",
        activityText("servers.claimed", { server: server.name }),
        "Deplo",
      );
      return;
    }
    if (r.setAside)
      claims.last.set(serverId, {
        setAsideAt: new Date(r.setAsideAtMs).toISOString(),
        left: r.left.map((l) => ({ kind: l.kind, name: l.name, app: l.app })),
      });
    else claims.last.delete(serverId);
  }
  // After the claim, and the only rewrite a link brings: one Traefik restart, not one per change.
  await bringTraefikToPin(serverId);
}
