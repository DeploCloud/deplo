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
  | "mcp"
  | "extension";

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
  // The extension run that did it, whose own entry lists it too.
  runId: ID | null;
  appId: ID | null;
  databaseId: ID | null;
  createdAt: string;
  // Set on an "extension" entry: one run, whose steps are read on their own.
  run?: ActivityRun;
}

export interface ActivityRun {
  trigger: string;
  action: string;
  // Null on leftover data no installation is on record for.
  extensionName: string | null;
  iconUrl: string | null;
  // Whoever clicked may not use the function: nothing ran.
  denied: boolean;
  failure: string | null;
  error: string | null;
  // The label its extension gives the function, in the reader's language.
  label: string | null;
  // What it changed, as the log's own entries say it.
  changes: ActivityChange[];
}

export type ActivityChange = Pick<
  Activity,
  | "id"
  | "message"
  | "messageKey"
  | "params"
  | "mentionAt"
  | "appId"
  | "databaseId"
>;

export interface ActivityRunStep {
  id: ID;
  action: string;
  target: string | null;
  allowed: boolean;
  reason: string | null;
  createdAt: string;
}
