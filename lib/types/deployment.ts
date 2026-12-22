import type { ID, VarAuthor } from "./identity";

export const DEFAULT_LOG_RANGE_DAYS = 7;
export const MAX_LOG_RANGE_DAYS = 90;
export const MIN_LOG_RANGE_DAYS = 1;

// How many deployments of one App the maintenance sweep leaves, with their logs and pictures.
export const DEFAULT_DEPLOYMENTS_KEPT = 100;
export const MIN_DEPLOYMENTS_KEPT = 10;
export const MAX_DEPLOYMENTS_KEPT = 1000;

export type DeploymentStatus =
  "queued" | "building" | "ready" | "error" | "canceled";

export type DeploymentEnvironment = "production" | "preview";

// GitHub's verdict; null is unsigned, or a host that does not say.
export type CommitSignature = "verified" | "unverified";

export interface Deployment {
  id: ID;
  appId: ID;
  status: DeploymentStatus;
  environment: DeploymentEnvironment;
  deployKey: string;
  previewId: ID | null;
  prNumber: number | null;
  serverId: ID | null;
  buildServerId: ID | null;
  commitSha: string;
  commitMessage: string;
  commitAuthor: string;
  commitSignature: CommitSignature | null;
  branch: string;
  url: string;
  createdAt: string;
  startedAt: string | null;
  readyAt: string | null;
  buildDurationMs: number | null;
  forceRecreate: boolean;
  pullBase: boolean;
  imageRef: string | null;
  rollbackOf: ID | null;
  creator: string;
  creatorUserId: ID | null;
  creatorExtension?: string | null;
  creatorUser: VarAuthor | null;
  creatorProvider: string | null;
  // Queued until GitHub lets it through.
  waitUntil?: string | null;
  waitReason?: string | null;
}

export type LogLevel =
  "info" | "warn" | "error" | "debug" | "command" | "success";

export interface LogLine {
  ts: string;
  level: LogLevel;
  text: string;
}
