import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { listServersForCurrentTeam } from "../servers/roster";
import { getDb } from "../../db/client";
import { backupDestination as destTable } from "../../db/schema/control-plane/backups";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { destinationToRow } from "../backup-rows";
import { assertSafeOutboundUrl } from "../../outbound-url";
import { s3ArgsIssue } from "../../backups/s3-args";
import { actorName } from "../../auth/current-user";
import { isDeploHostServer } from "../../deploy/domains";
import { serverLabel } from "../../utils";
import { newId, nowIso } from "../../ids";
import {
  requireActiveTeamId,
  requireCapability,
  requireInstanceAdmin,
} from "../../membership";
import { recordActivity } from "../activity";
import { encryptSecret } from "../../crypto";
import { withServerName, type DestinationDTO } from "./dto";
import type {
  BackupDestination,
  DestinationKind,
  DestinationStatus,
  S3Provider,
} from "../../types/backup";

export {
  assertSafeOutboundUrl,
  __setDnsLookupForTest,
  __resetDnsLookupForTest,
} from "../../outbound-url";
import { userError } from "../../i18n/user-error";
import { capsServerChoice } from "../team-lifecycle/ceiling";
import { activityText } from "../../i18n/activity-text";

export interface CreateDestinationInput {
  name: string;
  kind: DestinationKind;
  provider?: S3Provider | null;
  endpoint?: string | null;
  region?: string | null;
  bucket?: string | null;
  accessKey?: string | null;
  secretKey?: string | null;
  allowPrivateEndpoint?: boolean | null;
  s3ExtraArgs?: string | null;
  serverId?: string | null;
  path?: string | null;
}

export async function createDestination(
  input: CreateDestinationInput,
): Promise<DestinationDTO> {
  const { membership } = await requireCapability("manage_backup_destinations");
  const actor = await actorName();
  if (!input.name.trim()) throw userError("backups.nameRequired");

  const base = {
    id: newId("dst"),
    teamId: membership.teamId,
    name: input.name.trim(),
    status: "unverified" as DestinationStatus,
    createdAt: nowIso(),
    lastTestAt: null,
    lastTestError: null,
    lastTestServerId: null,
    lastTestMs: null,
    lastFreeBytes: null,
    lastTotalBytes: null,
    resolvedPath: null,
    recoveryKeySavedAt: null,
  };

  let d: BackupDestination;
  if (input.kind === "server") {
    if (await capsServerChoice(membership.teamId))
      throw userError("teams.ceiling.serverDestination");
    d = { ...base, ...(await serverDestinationFields(input)) };
  } else {
    d = { ...base, ...(await s3DestinationFields(input)) };
  }

  await getDb().insert(destTable).values(destinationToRow(d));
  await recordActivity(
    "s3",
    activityText("destinations.added", { name: d.name }),
    actor,
    null,
    d.teamId,
  );
  return withServerName(d);
}

async function s3DestinationFields(input: CreateDestinationInput) {
  const bucket = (input.bucket ?? "").trim();
  if (!bucket) throw userError("backups.destination.bucketRequired");
  assertUsableBucketName(bucket);
  if (!input.accessKey || !input.secretKey)
    throw userError("backups.destination.keysRequired");
  const region = (input.region ?? "").trim() || "auto";
  assertUsableRegion(region);
  const allowPrivateEndpoint = Boolean(input.allowPrivateEndpoint);
  // The agent dials this address as root, so reaching inside the network is never a team capability.
  if (allowPrivateEndpoint) await requireInstanceAdmin();
  if (!allowPrivateEndpoint)
    await assertSafeOutboundUrl((input.endpoint ?? "").trim(), "Endpoint", {
      allowHttp: true,
    });
  else assertHttpUrl((input.endpoint ?? "").trim());

  const rawArgs = (input.s3ExtraArgs ?? "").trim();
  const argsIssue = s3ArgsIssue(rawArgs);
  if (argsIssue)
    throw userError(`backups.destination.s3Args.${argsIssue.id}`, argsIssue);
  const s3ExtraArgs = rawArgs || null;

  const { identity, recipient } = await generateAgeKeypair();
  return {
    kind: "s3" as const,
    provider: input.provider ?? "other",
    endpoint: (input.endpoint ?? "").trim(),
    region,
    bucket,
    accessKeyEnc: encryptSecret(input.accessKey),
    secretKeyEnc: encryptSecret(input.secretKey),
    allowPrivateEndpoint,
    s3ExtraArgs,
    serverId: null,
    path: null,
    ageRecipient: recipient,
    ageIdentityEnc: encryptSecret(identity),
  };
}

function assertUsableBucketName(bucket: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,62}$/.test(bucket))
    throw userError("backups.destination.bucketName");
}

function assertUsableRegion(region: string): void {
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(region))
    throw userError("backups.destination.region");
}

function assertHttpUrl(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw userError("backups.destination.endpointInvalid");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw userError("backups.destination.endpointNotHttp");
  if (!url.hostname) throw userError("backups.destination.endpointNoHost");
}

async function serverDestinationFields(input: CreateDestinationInput) {
  const serverId = input.serverId?.trim();
  if (!serverId) throw userError("backups.destination.serverRequired");
  const reachable = await listServersForCurrentTeam();
  const server = reachable.find((s) => s.id === serverId);
  if (!server) throw userError("notFound");
  if (!server.agent?.certFingerprint)
    throw userError("backups.destination.noAgent", {
      server: serverLabel(server),
    });
  if (server.importOnly)
    throw userError("backups.destination.migrationSource", {
      server: serverLabel(server),
    });

  const path = input.path?.trim() || null;
  if (path) {
    await requireInstanceAdmin();
    if (!path.startsWith("/"))
      throw userError("backups.destination.pathAbsolute");
  }

  const { identity, recipient } = await generateAgeKeypair();
  return {
    kind: "server" as const,
    provider: null,
    endpoint: null,
    region: null,
    bucket: null,
    accessKeyEnc: null,
    secretKeyEnc: null,
    allowPrivateEndpoint: false,
    s3ExtraArgs: null,
    serverId,
    path,
    ageRecipient: recipient,
    ageIdentityEnc: encryptSecret(identity),
  };
}

async function generateAgeKeypair(): Promise<{
  identity: string;
  recipient: string;
}> {
  const age = await import("age-encryption");
  const identity = await age.generateX25519Identity();
  const recipient = await age.identityToRecipient(identity);
  return { identity, recipient };
}

export async function ensureDefaultDestination(): Promise<void> {
  const teamId = await requireActiveTeamId();
  const claimed = await getDb()
    .update(teamsTable)
    .set({ backupDefaultSeededAt: nowIso() })
    .where(
      and(eq(teamsTable.id, teamId), isNull(teamsTable.backupDefaultSeededAt)),
    )
    .returning({ id: teamsTable.id });
  if (claimed.length === 0) return;
  const release = () =>
    getDb()
      .update(teamsTable)
      .set({ backupDefaultSeededAt: null })
      .where(eq(teamsTable.id, teamId));

  const existing = await getDb()
    .select({ id: destTable.id })
    .from(destTable)
    .where(eq(destTable.teamId, teamId))
    .limit(1);
  if (existing.length > 0) return;

  try {
    const provisioned = (await listServersForCurrentTeam()).filter(
      (s) => s.agent?.certFingerprint && !s.importOnly,
    );
    const server =
      provisioned.find((s) => isDeploHostServer(s)) ?? provisioned[0];
    if (!server) {
      await release();
      return;
    }
    const name = isDeploHostServer(server)
      ? "This server"
      : serverLabel(server);

    await insertServerDestination(teamId, server.id, name);
  } catch {
    await release();
  }
}

/** A server-kind destination Deplo sets up itself, with its own recovery key. Ungated: callers gate. */
export async function insertServerDestination(
  teamId: string,
  serverId: string,
  name: string,
): Promise<BackupDestination> {
  const { identity, recipient } = await generateAgeKeypair();
  const d: BackupDestination = {
    id: newId("dst"),
    teamId,
    name,
    kind: "server",
    provider: null,
    s3ExtraArgs: null,
    endpoint: null,
    region: null,
    bucket: null,
    accessKeyEnc: null,
    secretKeyEnc: null,
    allowPrivateEndpoint: false,
    serverId,
    path: null,
    ageRecipient: recipient,
    ageIdentityEnc: encryptSecret(identity),
    recoveryKeySavedAt: null,
    status: "unverified",
    createdAt: nowIso(),
    lastTestAt: null,
    lastTestError: null,
    lastTestServerId: null,
    lastTestMs: null,
    lastFreeBytes: null,
    lastTotalBytes: null,
    resolvedPath: null,
  };
  await getDb().insert(destTable).values(destinationToRow(d));
  return d;
}
