import type { Capability } from "../types/identity";

// Where a permission reaches: one resource, the whole team, or the whole instance (ADR-0053).
export type Reach = "resource" | "team" | "instance";

// The instance power `requireInstanceAdmin` asks for, carried by the badge for that one action.
export const INSTANCE = "instance";

interface CatalogAction {
  capability: Capability | typeof INSTANCE;
  reach: Reach;
}

const action = (
  capability: Capability | typeof INSTANCE,
  reach: Reach,
): CatalogAction => ({ capability, reach });

/** Every Deplo action an extension can declare, and the one capability its badge carries. */
export const EXTENSION_ACTIONS = {
  "apps.list": action("view", "resource"),
  "apps.read": action("view", "resource"),
  "apps.create": action("create_apps", "resource"),
  "apps.deploy": action("deploy_apps", "resource"),
  "apps.redeploy": action("deploy_apps", "resource"),
  "apps.deploy.cancel": action("deploy_apps", "resource"),
  "apps.rollback": action("rollback_apps", "resource"),
  "apps.start": action("control_apps", "resource"),
  "apps.stop": action("control_apps", "resource"),
  "apps.restart": action("control_apps", "resource"),
  "apps.configure": action("configure_apps", "resource"),
  "apps.delete": action("delete_apps", "resource"),
  "apps.move": action("move_apps", "team"),
  "apps.console": action("open_app_console", "resource"),
  "apps.previews.manage": action("manage_previews", "team"),
  "apps.crons.manage": action("manage_crons", "resource"),
  "apps.security.ignore": action("ignore_security_updates", "resource"),

  "domains.read": action("view", "resource"),
  "domains.write": action("manage_domains", "resource"),
  "domains.delete": action("manage_domains", "resource"),
  "apps.basic_auth.write": action("manage_basic_auth", "resource"),
  "apps.env.read": action("view", "resource"),
  "apps.env.write": action("manage_env", "resource"),
  "apps.env.delete": action("manage_env", "resource"),
  "secrets.reveal": action("reveal_secrets", "resource"),

  "databases.list": action("view", "team"),
  "databases.read": action("view", "team"),
  "databases.create": action("create_databases", "team"),
  "databases.configure": action("configure_databases", "team"),
  "databases.start": action("control_databases", "team"),
  "databases.stop": action("control_databases", "team"),
  "databases.restart": action("control_databases", "team"),
  "databases.delete": action("delete_databases", "team"),
  "databases.console": action("open_database_console", "team"),
  "backups.read": action("view", "resource"),
  "backups.run": action("manage_backups", "resource"),
  "backups.schedule.write": action("manage_backups", "resource"),
  "backups.restore": action("restore_backups", "resource"),
  "backups.delete": action("delete_backups", "resource"),

  "folders.create": action("create_folders", "team"),
  "folders.organize": action("organize_folders", "team"),
  "folders.delete": action("delete_folders", "team"),
  "projects.create": action("create_projects", "team"),
  "projects.organize": action("organize_projects", "team"),
  "projects.delete": action("delete_projects", "team"),
  "environments.manage": action("manage_environments", "team"),

  "logs.read": action("view_logs", "resource"),
  "metrics.read": action("view_metrics", "resource"),
  "monitoring.manage": action("manage_monitoring", "team"),
  "activity.read": action("view_activity", "resource"),

  "team.read": action("view", "team"),
  "members.read": action("view", "team"),
  "notifications.manage": action("manage_notifications", "team"),
  "registries.manage": action("manage_registries", "team"),
  "servers.read": action("view", "team"),
  "servers.manage": action(INSTANCE, "instance"),
} as const satisfies Record<string, CatalogAction>;

export type ExtensionAction = keyof typeof EXTENSION_ACTIONS;

/** Permissions that touch no Deplo resource: the Judge checks them against the manifest alone. */
export const EXTENSION_ONLY_PERMISSIONS = [
  "storage.read",
  "storage.write",
  "cron",
  "ui.toast",
] as const;

/** The same, with a parameter after a colon: `net.fetch: hooks.slack.com`. */
export const PARAMETRIZED_PERMISSIONS = [
  "net.fetch",
  "net.fetch.configurable",
  "events.subscribe",
  "ui.slot",
] as const;

/** Never granted to an extension in v1: a manifest that asks for one does not install. */
export const NEVER_GRANTED: readonly Capability[] = [
  "manage_members",
  "manage_roles",
  "manage_team",
  "delete_team",
  "manage_tokens",
  "manage_mcp",
  "manage_git",
  "manage_backup_destinations",
  "move_databases",
];

export function isExtensionAction(name: string): name is ExtensionAction {
  return Object.hasOwn(EXTENSION_ACTIONS, name);
}
