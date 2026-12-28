import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { migrationRuns as runsTable } from "../../db/schema/control-plane/migration";
import {
  serverTeams as serverTeamsTable,
  servers as serversTable,
} from "../../db/schema/control-plane/servers";
import { serverToRow } from "../infra-rows";
import { sourceAgentReachable } from "../agent-reach";
import { isDeploHostServer, isThisMachineAddress } from "../../deploy/domains";
import { actorName } from "../../auth/current-user";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { newId, nowIso } from "../../ids";
import { bootstrapBaseUrl } from "./panel-address";
import { recordActivity } from "../activity";
import {
  mintBootstrap,
  storedBootstrapFor,
  installCommand,
  controlPlaneCert,
} from "../../agent/bootstrap";
import { listAllServers, getServerById, requireAdminServer } from "./roster";
import { cleanServerName, SERVER_NAME_MAX } from "./settings";
import { markDeploHost } from "./agent-identity";
import { canonicalHost, parseHostAddress } from "../../host-address";
import type { Server } from "../../types/server";
import { userError } from "../../i18n/user-error";
import { isHostingProfile } from "../hosting/profile";
import { activityText } from "../../i18n/activity-text";

export interface AddServerInput {
  name: string;
  /** A migration source's machine; for any other server only where its Apps answer (ADR-0050). */
  host?: string;
  allTeams?: boolean;
  storageOnly?: boolean;
  buildOnly?: boolean;
  importOnly?: boolean;
  teamIds?: string[];
  /** The admin read that, on an http Deplo, the install travels unencrypted. */
  acceptUnencrypted?: boolean;
  /** DEP-287: on a hosting Deplo, staff accept a server that cannot keep container users apart. */
  acceptSharedUserIds?: boolean;
}

export interface AddServerResult {
  server: Server;
  installCommand: string;
}

export async function addServer(
  input: AddServerInput,
): Promise<AddServerResult> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  const importOnly = input.importOnly ?? false;
  let host = "";
  if (!importOnly && input.host?.trim())
    throw userError("servers.address.foundByDeplo");
  if (importOnly) {
    const parsed = parseHostAddress(input.host);
    if (!parsed) throw userError("servers.address.invalid");
    host = parsed.host;
  }

  const { rawToken, stored } = mintBootstrap();
  // A server Deplo adds is never the machine it runs on: the installer enrolled that one.
  const baseUrl = await bootstrapBaseUrl({});
  if (!importOnly && baseUrl.startsWith("http://") && !input.acceptUnencrypted)
    throw userError("servers.enroll.unencrypted");
  const { fingerprint, insecure, pin } = await controlPlaneCert(baseUrl);

  if (importOnly) {
    const reached = await existingImportSource(host);
    if (reached && !reached.importOnly)
      return { server: reached, installCommand: "" };
    if (reached) {
      await claimImportSource(reached, teamId);
      return reached.agent && (await sourceAgentReachable(reached.id))
        ? { server: reached, installCommand: "" }
        : reissueBootstrap(reached.id);
    }
  }

  const allTeams = importOnly ? false : (input.allTeams ?? true);
  const teamIds = importOnly
    ? [teamId]
    : allTeams
      ? []
      : [...new Set(input.teamIds ?? [])];

  const server: Server = {
    id: newId("srv"),
    name: cleanServerName(
      (input.name.trim() || host || "server").slice(0, SERVER_NAME_MAX),
    ),
    host,
    type: "remote",
    status: "provisioning",
    ip: host,
    dockerVersion: "",
    traefikEnabled: false,
    cpuCores: 0,
    memoryMb: 0,
    diskGb: 0,
    allTeams,
    storageOnly: !importOnly && (input.storageOnly ?? false),
    buildOnly: !importOnly && !input.storageOnly && (input.buildOnly ?? false),
    buildFallback: null,
    generatedAddressFamily: null,
    preferredAddress: null,
    importOnly,
    acceptSharedUserIds: input.acceptSharedUserIds ?? false,
    uninstallPending: false,
    uninstallError: "",
    hostArch: "",
    deployConcurrency: 1,
    createdAt: nowIso(),
    bootstrap: stored,
  };
  await getDb().transaction(async (tx) => {
    await tx.insert(serversTable).values(serverToRow(server));
    if (teamIds.length > 0)
      await tx
        .insert(serverTeamsTable)
        .values(teamIds.map((teamId) => ({ serverId: server.id, teamId })));
  });
  await recordActivity(
    "server",
    activityText("servers.added", { server: server.name }),
    actor,
    null,
    teamId,
  );

  return {
    server,
    installCommand: installCommand({
      baseUrl,
      rawToken,
      fingerprint,
      insecure,
      pin,
      storageOnly: server.storageOnly,
      buildOnly: server.buildOnly,
      importOnly: server.importOnly,
      hosting: await isHostingProfile(),
    }),
  };
}

async function existingImportSource(host: string): Promise<Server | null> {
  if (isThisMachineAddress(host)) throw userError("servers.enroll.thisMachine");
  return (await listAllServers()).find((s) => serverAt(s, host)) ?? null;
}

function serverAt(s: Server, host: string): boolean {
  const a = canonicalHost(host);
  return canonicalHost(s.ip) === a || canonicalHost(s.host) === a;
}

async function claimImportSource(
  source: Server,
  teamId: string,
): Promise<void> {
  const [held] = await getDb()
    .select({ teamId: serverTeamsTable.teamId })
    .from(serverTeamsTable)
    .where(eq(serverTeamsTable.serverId, source.id))
    .limit(1);
  if (!held)
    await getDb()
      .insert(serverTeamsTable)
      .values({ serverId: source.id, teamId })
      .onConflictDoNothing();
  else if (held.teamId !== teamId) {
    const live = await getDb()
      .select({ id: runsTable.id })
      .from(runsTable)
      .where(
        and(eq(runsTable.teamId, held.teamId), eq(runsTable.status, "running")),
      )
      .limit(1);
    if (live.length > 0)
      throw userError("servers.enroll.sourceBusy", { server: source.name });
    await getDb()
      .update(serverTeamsTable)
      .set({ teamId })
      .where(
        and(
          eq(serverTeamsTable.serverId, source.id),
          eq(serverTeamsTable.teamId, held.teamId),
        ),
      );
  }
  await getDb()
    .update(serversTable)
    .set({
      uninstallNextAt: null,
      uninstallRunId: null,
      uninstallAttempts: 0,
      uninstallError: "",
    })
    .where(eq(serversTable.id, source.id));
}

export async function ensureDeploHostServer(): Promise<void> {
  const rawToken = process.env.DEPLO_HOST_BOOTSTRAP_TOKEN?.trim();
  const stored = rawToken ? storedBootstrapFor(rawToken) : null;
  const all = await listAllServers();
  // The server the installer's own token enrolled is the machine Deplo runs on (ADR-0050).
  const byToken = stored
    ? all.find((s) => s.bootstrap?.tokenHash === stored.tokenHash)
    : undefined;
  let existing = all.find((s) => isDeploHostServer(s)) ?? byToken;
  // An install from before the mark: recognised by its address this once, by the mark ever after.
  existing ??= all.find(
    (s) =>
      !s.importOnly &&
      (isThisMachineAddress(s.ip) || isThisMachineAddress(s.host)),
  );
  if (existing && !existing.deploHost) await markDeploHost(existing.id);
  const raw = process.env.DEPLO_SERVER_IP?.trim();
  if (!stored || !raw) return;
  const ip = parseHostAddress(raw)?.host ?? raw;

  // The installer moved this machine to an address its row is not at (its IPv4 went away): the address follows.
  if (
    existing &&
    existing.id === byToken?.id &&
    !isThisMachineAddress(existing.ip) &&
    !isThisMachineAddress(existing.host)
  ) {
    await getDb()
      .update(serversTable)
      .set({ ip, host: ip })
      .where(eq(serversTable.id, existing.id));
    return;
  }

  if (existing) {
    // The installer mints a new token when this machine's agent is gone: enrolling again is what it asks for.
    const renewed =
      !!existing.bootstrap?.usedAt &&
      existing.bootstrap.tokenHash !== stored.tokenHash;
    if (!renewed && (existing.agent || existing.status !== "provisioning"))
      return;
    await getDb()
      .update(serversTable)
      .set({
        bootstrapTokenHash: stored.tokenHash,
        bootstrapExpiresAt: stored.expiresAt,
        bootstrapUsedAt: stored.usedAt,
      })
      .where(eq(serversTable.id, existing.id));
    return;
  }

  const server: Server = {
    id: newId("srv"),
    name: process.env.DEPLO_HOST_NAME?.trim() || ip,
    host: ip,
    type: "remote",
    status: "provisioning",
    ip,
    dockerVersion: "",
    traefikEnabled: false,
    cpuCores: 0,
    memoryMb: 0,
    diskGb: 0,
    allTeams: true,
    storageOnly: false,
    buildOnly: false,
    buildFallback: null,
    generatedAddressFamily: null,
    preferredAddress: null,
    importOnly: false,
    uninstallPending: false,
    uninstallError: "",
    hostArch: "",
    deployConcurrency: 1,
    createdAt: nowIso(),
    bootstrap: stored,
    deploHost: true,
  };
  await getDb().insert(serversTable).values(serverToRow(server));
}

/** The install reaches this server over plain http: the admin accepts that before a command is minted. */
export async function installTravelsUnencrypted(
  server: Pick<Server, "importOnly" | "deploHost">,
): Promise<boolean> {
  // The host's own install runs over loopback; a migration source is never asked, as in addServer.
  if (server.importOnly || isDeploHostServer(server)) return false;
  return (await bootstrapBaseUrl(server)).startsWith("http://");
}

export async function reissueBootstrap(
  id: string,
  opts: { acceptUnencrypted?: boolean } = {},
): Promise<AddServerResult> {
  const { teamId, user, server } = await requireAdminServer(id);
  if ((await installTravelsUnencrypted(server)) && !opts.acceptUnencrypted)
    throw userError("servers.enroll.unencrypted");

  const { rawToken, stored } = mintBootstrap();
  const baseUrl = await bootstrapBaseUrl(server);
  const { fingerprint, insecure, pin } = await controlPlaneCert(baseUrl);
  await getDb()
    .update(serversTable)
    .set({
      bootstrapTokenHash: stored.tokenHash,
      bootstrapExpiresAt: stored.expiresAt,
      bootstrapUsedAt: stored.usedAt,
      ...(server.agent ? {} : { status: "provisioning" as const }),
    })
    .where(eq(serversTable.id, id));
  const fresh = (await getServerById(id))!;
  const hosting = await isHostingProfile();
  await recordActivity(
    "server",
    activityText("servers.installReissued", { server: server.name }),
    user.name,
    null,
    teamId,
  );
  return {
    server: fresh,
    installCommand: installCommand({
      baseUrl,
      rawToken,
      fingerprint,
      insecure,
      pin,
      // The same server again: the installer replaces its agent rather than stopping at it. In hosting
      // one never linked is still new: its machine must have no containers.
      reinstall: !hosting || !!server.agent || isDeploHostServer(server),
      storageOnly: fresh.storageOnly,
      buildOnly: fresh.buildOnly,
      importOnly: fresh.importOnly,
      hosting,
    }),
  };
}
