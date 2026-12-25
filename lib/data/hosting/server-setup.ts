import "server-only";

import { asc, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { serverReachProbes } from "../../db/schema/control-plane/network";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { nowIso } from "../../ids";
import { actorName } from "../../auth/current-user";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { connectAgent, readAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  ACCESS_LOG_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
  HOST_AUDIT_CAPABILITY,
  HOST_GUARD_CAPABILITY,
  SMTP_BLOCK_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import type { Server } from "../../types/server";
import { recordActivity } from "../activity";
import { serverTeamIds } from "../ip-pool/binding";
import { SETTINGS_ID } from "../instance-settings/settings-store";
import { withKeyedLock } from "../keyed-mutex";
import { getServerById, listAllServers } from "../servers/roster";
import { isHostingProfile } from "./profile";
import { sendTeamSmtp } from "./smtp";
import { serversRefusedForSharedUserIds } from "./userns";

const MAX_INT32 = 2 ** 31 - 1;
// 10 GB for each log of each server: past it the oldest days go first.
const LOG_MAX_MB = 10 * 1024;

/** Every time a hosting server links: port 25 as staff left it, the host guarded, the logs on; the host check once. */
export async function hostingLinkSetup(
  serverId: string,
  hello: { capabilities: readonly string[] },
): Promise<void> {
  if (!(await isHostingProfile())) return;
  const server = await getServerById(serverId);
  if (!server || server.storageOnly || server.importOnly) return;
  const caps = hello.capabilities;
  const blockSmtp = caps.includes(SMTP_BLOCK_CAPABILITY);
  const guardHost = caps.includes(HOST_GUARD_CAPABILITY);
  const logs = logsKept(server, caps);
  const audit =
    caps.includes(HOST_AUDIT_CAPABILITY) &&
    (await hostAudit(serverId)).checkedAt === null;
  if (!blockSmtp && !guardHost && !logs && !audit) return;
  const conn = await connectAgent(serverId);
  try {
    if (blockSmtp || guardHost)
      await conn.applyHostFirewall({ blockSmtp, guardHost });
    if (blockSmtp) await sendSmtpOfTeams(conn, serverId);
    if (logs) await sendServerLogs(conn, serverId, logs);
    if (audit) await runHostAudit(conn, serverId);
  } finally {
    conn.close();
  }
}

// The server agent keeps the last choice it was sent: one made while it was off arrives here.
async function sendSmtpOfTeams(
  conn: AgentConnection,
  serverId: string,
): Promise<void> {
  for (const teamId of await serverTeamIds(serverId))
    await sendTeamSmtp(conn, teamId, serverId).catch((e) =>
      console.warn(`[deplo] port 25 for ${teamId} on ${serverId}:`, e),
    );
}

interface LogsKept {
  connections: boolean;
  access: boolean;
}

/** Which of the two logs that server keeps; null for neither. A build server gets no visits. */
function logsKept(server: Server, caps: readonly string[]): LogsKept | null {
  const connections = caps.includes(EGRESS_LOG_CAPABILITY);
  const access = caps.includes(ACCESS_LOG_CAPABILITY) && !server.buildOnly;
  return connections || access ? { connections, access } : null;
}

async function sendServerLogs(
  conn: AgentConnection,
  serverId: string,
  { connections, access }: LogsKept,
): Promise<void> {
  // Read inside the lock: a link that read the old days must not land after the new ones.
  await withKeyedLock(`server-logs:${serverId}`, async () => {
    const days = await networkLogDays();
    await conn.applyServerLogs({
      connections: {
        enabled: connections,
        keepDays: days.connections,
        maxMb: LOG_MAX_MB,
      },
      access: { enabled: access, keepDays: days.access, maxMb: LOG_MAX_MB },
    });
  });
}

export interface NetworkLogDays {
  connections: number;
  access: number;
}

/** Ungated: how many days each server keeps its connections log and its visits log. */
export async function networkLogDays(): Promise<NetworkLogDays> {
  const [row] = await getDb()
    .select({
      connections: instanceSettings.connectionLogDays,
      access: instanceSettings.accessLogDays,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID));
  return (
    row ?? {
      connections: instanceSettings.connectionLogDays.default as number,
      access: instanceSettings.accessLogDays.default as number,
    }
  );
}

export interface NetworkLogDaysChange extends NetworkLogDays {
  /** Names of the servers that did not take it now; each takes it at its next link. */
  notApplied: string[];
}

export async function setNetworkLogDays(
  input: Partial<NetworkLogDays>,
): Promise<NetworkLogDaysChange> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  return writeNetworkLogDays(input, { actor: await actorName(), teamId });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. No `teamId` is an instance event. */
export async function writeNetworkLogDays(
  input: Partial<NetworkLogDays>,
  opts: { actor: string; teamId?: string },
): Promise<NetworkLogDaysChange> {
  const { connections, access } = input;
  for (const days of [connections, access])
    if (
      days !== undefined &&
      !(Number.isInteger(days) && days >= 1 && days <= MAX_INT32)
    )
      throw userError("instance.networkLogDays");
  const set = {
    connectionLogDays: connections,
    accessLogDays: access,
    updatedAt: nowIso(),
  };
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, ...set })
    .onConflictDoUpdate({ target: instanceSettings.id, set });
  const days = await networkLogDays();
  await recordActivity(
    "instance",
    activityText("instance.networkLogDays", {
      connections: days.connections,
      access: days.access,
    }),
    opts.actor,
    null,
    opts.teamId,
  );
  return { ...days, notApplied: await resendServerLogs() };
}

async function resendServerLogs(): Promise<string[]> {
  if (!(await isHostingProfile())) return [];
  const servers = (await listAllServers()).filter(
    (s) => s.agent?.certFingerprint && !s.storageOnly && !s.importOnly,
  );
  const refused = await serversRefusedForSharedUserIds(servers);
  const missed = await Promise.all(
    servers
      .filter((s) => !refused.has(s.id))
      .map(async (server) => {
        try {
          const conn = await readAgent(server.id);
          try {
            const logs = logsKept(server, (await conn.hello()).capabilities);
            if (logs) await sendServerLogs(conn, server.id, logs);
          } finally {
            conn.close();
          }
          return [];
        } catch (e) {
          console.warn(`[deplo] network log days on ${server.id}:`, e);
          return [server.name];
        }
      }),
  );
  return missed.flat();
}

/** Ungated, for the hosting engine: the caller holds its own gate. Whether customers may run where container users are not kept apart. */
export async function acceptSharedUserIds(
  serverId: string,
  accepted: boolean,
  opts: { actor: string },
): Promise<void> {
  const server = await getServerById(serverId);
  if (!server) throw userError("apps.server.notFound");
  if ((server.acceptSharedUserIds ?? false) === accepted) return;
  await getDb()
    .update(serversTable)
    .set({ acceptSharedUserIds: accepted })
    .where(eq(serversTable.id, serverId));
  await recordActivity(
    "instance",
    activityText(
      accepted
        ? "instance.sharedUserIdsAccepted"
        : "instance.sharedUserIdsRefused",
      { server: server.name },
    ),
    opts.actor,
  );
  if (accepted) await setUpAccepted(serverId);
}

// The gate refused the setup at its link, so port 25 and the host are still open there.
async function setUpAccepted(serverId: string): Promise<void> {
  if (!(await isHostingProfile())) return;
  try {
    const conn = await readAgent(serverId);
    const hello = await conn.hello().finally(() => conn.close());
    await hostingLinkSetup(serverId, hello);
  } catch (e) {
    console.warn(`[deplo] hosting setup of ${serverId} once accepted:`, e);
  }
}

export interface HostAuditDTO {
  checkedAt: string | null;
  /** What a customer's container reached that it should not have. */
  findings: number;
  probes: {
    target: string;
    address: string;
    port: number;
    reachable: boolean;
    expected: boolean;
  }[];
}

async function hostAudit(serverId: string): Promise<HostAuditDTO> {
  const rows = await getDb()
    .select()
    .from(serverReachProbes)
    .where(eq(serverReachProbes.serverId, serverId))
    .orderBy(asc(serverReachProbes.position));
  return {
    checkedAt: rows[0]?.checkedAt ?? null,
    findings: rows.filter((r) => r.reachable && !r.expected).length,
    probes: rows.map(({ target, address, port, reachable, expected }) => ({
      target,
      address,
      port,
      reachable,
      expected,
    })),
  };
}

export async function serverHostAudit(serverId: string): Promise<HostAuditDTO> {
  await requireInstanceAdmin();
  return hostAudit(serverId);
}

export async function auditServerHostReach(
  serverId: string,
): Promise<HostAuditDTO> {
  await requireInstanceAdmin();
  if (!(await getServerById(serverId))) throw userError("apps.server.notFound");
  const conn = await connectAgent(serverId);
  try {
    const { capabilities } = await conn.hello();
    if (!capabilities.includes(HOST_AUDIT_CAPABILITY))
      throw userError("servers.hosting.auditTooOld");
    await runHostAudit(conn, serverId);
  } finally {
    conn.close();
  }
  return hostAudit(serverId);
}

async function runHostAudit(
  conn: AgentConnection,
  serverId: string,
): Promise<void> {
  const { probes } = await conn.auditHostReach({ network: "" });
  const at = nowIso();
  await getDb().transaction(async (tx) => {
    await tx
      .delete(serverReachProbes)
      .where(eq(serverReachProbes.serverId, serverId));
    if (probes.length)
      await tx.insert(serverReachProbes).values(
        probes.map((p, position) => ({
          serverId,
          position,
          target: p.target,
          address: p.address,
          port: p.port,
          reachable: p.reachable,
          expected: p.expected,
          checkedAt: at,
        })),
      );
  });
}
