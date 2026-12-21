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

export type ActivityParamValue =
  | string
  | number
  | Date
  | { error: string; params: Record<string, string | number | Date> };
export type StoredActivityParams = Record<string, ActivityParamValue>;

export interface Activity {
  id: ID;
  seq: number;
  // NULL for an instance event.
  teamId: ID | null;
  type: ActivityType;
  // English as written, or the reader's language once localizeActivity has run.
  message: string;
  messageKey: string | null;
  params: StoredActivityParams;
  // Where the App or database name starts in `message`, for its link.
  mentionAt: number | null;
  actor: string;
  actorUserId: ID | null;
  actorUser: VarAuthor | null;
  actorProvider: string | null;
  actorExtension: string | null;
  appId: ID | null;
  databaseId: ID | null;
  createdAt: string;
}
