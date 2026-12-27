import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { recordActivity } from "../activity";
import { requireInstanceAdmin } from "../../membership";
import { fleetAgentRelease } from "../developer-mode/agent-build";
import { AgentReleaseUnavailableError } from "../../infra/agent-client/errors";
import { agentBehind, agentReach, reportedAgentVersion } from "../../version";
import { attemptAgentUpdate } from "./agent-rollout";
import { serverWildcardIp } from "./addresses";
import { rehostServerDomains } from "./address-family";
import {
  type AgentUpdateDTO,
  claimAgentUpdate,
  getAgentUpdate,
  toAgentUpdateDTO,
} from "./agent-update-state";
import { assertNotMigrationSource, requireAdminServer } from "./roster";
import { unlinkedServerError } from "./panel-address";
import { parseHostAddress } from "../../host-address";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export interface UpdateServerAddressInput {
  id: string;
  address: string;
  keepHost?: boolean;
}

/** A migration source's address: the other platform's machine. Deplo finds every other server's itself (ADR-0050). */
export async function updateServerAddress(
  input: UpdateServerAddressInput,
): Promise<void> {
  const { teamId, user, server } = await requireAdminServer(input.id);
  if (!server.importOnly) throw userError("servers.address.foundByDeplo");

  if (!input.address.trim()) throw userError("servers.address.required");
  const parsed = parseHostAddress(input.address);
  if (!parsed) throw userError("servers.address.invalid");
  const address = parsed.host;
  // Two servers may share one public address (ADR-0050): several machines behind one router.
  if (address === server.host && address === server.ip) return;

  const moved = { ...(input.keepHost ? {} : { host: address }), ip: address };
  const fromIp = await serverWildcardIp(server);
  const updated = await getDb()
    .update(serversTable)
    .set(moved)
    .where(eq(serversTable.id, input.id))
    .returning({ id: serversTable.id });
  if (updated.length === 0) throw userError("apps.server.notFound");
  // Generated names embed the address, so they move with it or answer from the old machine.
  const toIp = await serverWildcardIp({ ...server, ...moved });
  if (fromIp && toIp && fromIp !== toIp)
    await rehostServerDomains(server.id, fromIp, toIp);
  await recordActivity(
    "server",
    activityText("servers.addressChanged", { server: server.name, address }),
    user.name,
    null,
    teamId,
  );
}

/** Where this server's agent update stands; null when nothing is in flight or failed. */
export async function serverAgentUpdate(
  id: string,
): Promise<AgentUpdateDTO | null> {
  await requireInstanceAdmin();
  const row = await getAgentUpdate(id);
  return row ? toAgentUpdateDTO(row) : null;
}

/** The Retry now button: only after Deplo's own attempt failed, never two at once. */
export async function retryServerAgentUpdate(
  id: string,
): Promise<AgentUpdateDTO> {
  const { user, server } = await requireAdminServer(id);
  assertNotMigrationSource(server);
  if (!server.agent?.certFingerprint)
    throw userError("servers.agent.notProvisioned");
  const reach = agentReach(server);
  if (reach === "reinstall") throw userError("servers.agent.reinstall");
  if (reach === "unlinked") throw await unlinkedServerError();
  const release = await fleetAgentRelease();
  if (!release) throw new AgentReleaseUnavailableError();
  if (!agentBehind(reportedAgentVersion(server), release.version))
    throw userError("servers.agent.upToDate", {
      version: String(reportedAgentVersion(server)),
    });
  const existing = await getAgentUpdate(id);
  if (!existing?.attempts) throw userError("servers.agent.updatingOnItsOwn");
  const row = await claimAgentUpdate(id, true, release.version);
  if (!row) throw userError("servers.agent.updateRunning");
  void attemptAgentUpdate(server, row, user.name);
  return toAgentUpdateDTO(row);
}
