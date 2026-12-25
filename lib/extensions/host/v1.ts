import { z } from "zod";

import type { App, AppStatus } from "../../types/app";
import type { Backup } from "../../types/backup";
import type { DatabaseStatus } from "../../types/database";
import type { DeploymentStatus } from "../../types/deployment";
import type { Domain, DomainStatus } from "../../types/domain";
import type { ExtensionAction } from "../catalog";
import type { ErrorCode } from "./protocol";

// The v1 read contract: one input schema per action, outputs below. See extension-sdk.md §4.

/** An answer with a fixed code, raised by the Executor; its message is not part of the contract. */
export class V1Error extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) =>
  new V1Error("NOT_FOUND", `No such ${what}.`);

const id = z.string().min(1).max(100);
const team = { teamId: id.optional() };
const page = {
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).max(10_000).default(0),
};
const oneOf = <T extends { appId?: string; databaseId?: string }>(v: T) =>
  !(v.appId && v.databaseId);

interface Read {
  input: z.ZodType;
  // A list: on a run with no team, one decision per team and the results merged.
  list: boolean;
  // A list paged with limit and offset.
  paged: boolean;
}

const read = (
  input: z.ZodType,
  shape: "one" | "list" | "paged" = "paged",
): Read => ({
  input,
  list: shape !== "one",
  paged: shape === "paged",
});

export const V1_READS = {
  "apps.list": read(z.strictObject({ ...team, ...page })),
  "apps.read": read(z.strictObject({ appId: id }), "one"),
  "domains.read": read(
    z.strictObject({ ...team, appId: id.optional(), ...page }),
  ),
  "apps.env.read": read(z.strictObject({ appId: id }), "list"),
  "databases.list": read(z.strictObject({ ...team, ...page })),
  "databases.read": read(z.strictObject({ databaseId: id }), "one"),
  "backups.read": read(
    z
      .strictObject({
        ...team,
        appId: id.optional(),
        databaseId: id.optional(),
        ...page,
      })
      .refine(oneOf, "give appId or databaseId, not both"),
  ),
  "logs.read": read(
    z.strictObject({
      appId: id,
      lines: z.number().int().min(1).max(500).default(200),
      container: z.string().min(1).max(200).optional(),
    }),
    "one",
  ),
  "metrics.read": read(
    z
      .strictObject({ appId: id.optional(), databaseId: id.optional() })
      .refine((v) => !!v.appId !== !!v.databaseId, "give appId or databaseId"),
    "one",
  ),
  "activity.read": read(
    z
      .strictObject({
        ...team,
        appId: id.optional(),
        databaseId: id.optional(),
        ...page,
      })
      .refine(oneOf, "give appId or databaseId, not both"),
  ),
  "team.read": read(z.strictObject({ ...team, ...page })),
  "members.read": read(z.strictObject({ ...team, ...page })),
  "servers.read": read(
    z.strictObject({ ...team, serverId: id.optional(), ...page }),
  ),
} as const satisfies Partial<Record<ExtensionAction, Read>>;

export type V1Read = keyof typeof V1_READS;

export const isV1Read = (action: string): action is V1Read =>
  Object.hasOwn(V1_READS, action);

/** Five statuses, whatever Deplo grows inside: a new internal one never breaks an extension. */
export type V1Status = "running" | "stopped" | "deploying" | "busy" | "error";

const APP_STATUS: Record<AppStatus, V1Status> = {
  active: "running",
  idle: "stopped",
  queued: "deploying",
  building: "deploying",
  starting: "busy",
  stopping: "busy",
  restoring: "busy",
  error: "error",
};

const DATABASE_STATUS: Record<DatabaseStatus, V1Status> = {
  running: "running",
  stopped: "stopped",
  provisioning: "deploying",
  error: "error",
};

export type V1DeploymentStatus =
  "queued" | "building" | "success" | "failed" | "cancelled";

const DEPLOYMENT_STATUS: Record<DeploymentStatus, V1DeploymentStatus> = {
  queued: "queued",
  building: "building",
  ready: "success",
  error: "failed",
  canceled: "cancelled",
};

export type V1DomainStatus = "ready" | "pending" | "misconfigured" | "error";

const DOMAIN_STATUS: Record<DomainStatus, V1DomainStatus> = {
  valid: "ready",
  cloudflare: "ready",
  pending: "pending",
  misconfigured: "misconfigured",
  error: "error",
};

export const v1AppStatus = (s: AppStatus): V1Status => APP_STATUS[s] ?? "error";
export const v1DatabaseStatus = (s: DatabaseStatus): V1Status =>
  DATABASE_STATUS[s] ?? "error";
export const v1DeploymentStatus = (s: DeploymentStatus): V1DeploymentStatus =>
  DEPLOYMENT_STATUS[s] ?? "failed";
export const v1DomainStatus = (s: DomainStatus): V1DomainStatus =>
  DOMAIN_STATUS[s] ?? "error";

export interface V1App {
  id: string;
  teamId: string;
  slug: string;
  name: string;
  status: V1Status;
  url: string | null;
  projectId: string | null;
  environmentId: string | null;
  folderId: string | null;
  updatedAt: string;
}

export const v1App = (a: App): V1App => ({
  id: a.id,
  teamId: a.teamId,
  slug: a.slug,
  name: a.name,
  status: v1AppStatus(a.status),
  url: a.productionUrl,
  projectId: a.projectId ?? null,
  environmentId: a.environmentId ?? null,
  folderId: a.folderId ?? null,
  updatedAt: a.updatedAt,
});

export interface V1AppDetail extends V1App {
  latestDeployment: {
    id: string;
    status: V1DeploymentStatus;
    createdAt: string;
    readyAt: string | null;
  } | null;
}

export interface V1Domain {
  id: string;
  teamId: string;
  appId: string;
  name: string;
  status: V1DomainStatus;
  primary: boolean;
  https: boolean;
  redirectTo: string | null;
  pathPrefix: string | null;
  createdAt: string;
}

export const v1Domain = (d: Domain, teamId: string): V1Domain => ({
  id: d.id,
  teamId,
  appId: d.appId,
  name: d.name,
  status: v1DomainStatus(d.status),
  primary: d.primary,
  https: d.ssl,
  redirectTo: d.redirectTo,
  pathPrefix: d.pathPrefix ?? null,
  createdAt: d.createdAt,
});

export interface V1EnvVar {
  id: string;
  key: string;
  // Null for a secret: an extension never reads one through this action.
  value: string | null;
  secret: boolean;
}

export interface V1Database {
  id: string;
  teamId: string;
  name: string;
  engine: string;
  version: string;
  status: V1Status;
  environmentId: string | null;
  createdAt: string;
}

export interface V1Backup {
  id: string;
  teamId: string;
  name: string;
  target: { kind: "app" | "database"; id: string | null };
  schedule: string;
  timezone: string;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: "success" | "failed" | "running" | "cancelled" | "never";
  createdAt: string;
}

export const v1Backup = (b: Backup): V1Backup => ({
  id: b.id,
  teamId: b.teamId,
  name: b.name,
  target: {
    kind: b.targetKind === "app" ? "app" : "database",
    id: b.targetKind === "app" ? b.appId : b.databaseId,
  },
  schedule: b.schedule,
  timezone: b.timezone,
  enabled: b.enabled,
  lastRunAt: b.lastRunAt,
  lastStatus: b.lastStatus === "canceled" ? "cancelled" : b.lastStatus,
  createdAt: b.createdAt,
});

export interface V1Logs {
  container: string;
  lines: string[];
  truncated: boolean;
}

export interface V1Metrics {
  online: boolean;
  at: string;
  cpuPercent: number;
  memoryBytes: number;
  memoryLimitBytes: number;
  memoryPercent: number;
  networkInBytes: number;
  networkOutBytes: number;
  containers: number;
  running: number;
}

export interface V1Activity {
  id: string;
  teamId: string | null;
  type: string;
  message: string;
  actor: string;
  extension: string | null;
  appId: string | null;
  databaseId: string | null;
  createdAt: string;
}

export interface V1Team {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface V1Member {
  userId: string;
  teamId: string;
  name: string;
  username: string;
  role: "owner" | "member" | "viewer";
  roleName: string | null;
  joinedAt: string;
}

export interface V1Server {
  id: string;
  name: string;
  status: "online" | "warning" | "error" | "offline" | "provisioning";
  cpuCores: number;
  memoryMb: number;
  diskGb: number;
  createdAt: string;
}
