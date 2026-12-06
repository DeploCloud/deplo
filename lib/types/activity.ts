import type { ID, VarAuthor } from "./identity";

// How long an Activity entry is kept before the maintenance sweep removes it.
export const DEFAULT_ACTIVITY_KEEP_DAYS = 365;
export const MIN_ACTIVITY_KEEP_DAYS = 30;
export const MAX_ACTIVITY_KEEP_DAYS = 3650;

export type ActivityType =
  | "deployment"
  | "app"
  | "security_update"
  | "project"
  | "database"
  | "domain"
  | "env"
  | "member"
  | "security"
  | "server"
  | "integration"
  | "instance"
  | "backup"
  | "s3"
  | "cron"
  | "cleanup"
  | "monitoring"
  | "mcp";

export interface Activity {
  id: ID;
  seq: number;
  teamId: ID;
  type: ActivityType;
  message: string;
  actor: string;
  actorUserId: ID | null;
  actorUser: VarAuthor | null;
  actorProvider: string | null;
  appId: ID | null;
  databaseId: ID | null;
  createdAt: string;
}
