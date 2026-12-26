import type { InstanceAction } from "@deplocloud/sdk/manifest";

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
  "apps.env.read": action("manage_env", "resource"),
  "apps.env.write": action("manage_env", "resource"),
  "apps.env.delete": action("manage_env", "resource"),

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

// What a badge may do on the whole instance for one action; nobody's role or token ever holds one.
export type InstancePermission =
  | "view_users"
  | "manage_users"
  | "manage_services"
  | "manage_team_limits"
  | "view_servers"
  | "manage_servers"
  | "manage_ip_pool"
  | "view_abuse_logs"
  | "send_email"
  | "manage_integrations"
  | "manage_instance_settings";

const instance = (permission: InstancePermission, capability?: Capability) =>
  capability ? { permission, capability } : { permission };

/** The actions of the hosting profile's extension; `capability` rides along in the target team only (ADR-0053). */
export const INSTANCE_ACTIONS: Record<
  InstanceAction,
  { permission: InstancePermission; capability?: Capability }
> = {
  "users.provision": instance("manage_users"),
  "users.read": instance("view_users"),
  "users.update": instance("manage_users"),
  "users.activation_link": instance("manage_users"),
  "users.login_link": instance("manage_users"),
  "users.export": instance("manage_users"),
  "teams.provision": instance("manage_services"),
  "teams.rename": instance("manage_services"),
  "teams.suspend": instance("manage_services"),
  "teams.reactivate": instance("manage_services"),
  "teams.close": instance("manage_services"),
  "teams.cancel_close": instance("manage_services"),
  "teams.ceiling": instance("manage_team_limits"),
  "teams.quota": instance("manage_team_limits"),
  "teams.smtp": instance("manage_team_limits"),
  "apps.provision_template": instance("manage_services", "create_apps"),
  "apps.suspend": instance("manage_services"),
  "apps.reactivate": instance("manage_services"),
  "apps.close": instance("manage_services"),
  "apps.cancel_close": instance("manage_services"),
  "apps.move_server": instance("manage_services", "configure_apps"),
  "ip.pool.read": instance("manage_ip_pool"),
  "ip.pool.set": instance("manage_ip_pool"),
  "ip.subnets.read": instance("manage_ip_pool"),
  "ip.subnets.set": instance("manage_ip_pool"),
  "ip.subnets.remove": instance("manage_ip_pool"),
  "ip.assign": instance("manage_ip_pool"),
  "ip.release": instance("manage_ip_pool"),
  "ip.history": instance("manage_ip_pool"),
  "instance.teams.read": instance("view_users"),
  "servers.capacity": instance("view_servers"),
  "usage.read": instance("view_users"),
  "templates.read": instance("view_servers"),
  "abuse.search": instance("view_abuse_logs"),
  "email.send": instance("send_email"),
  "destinations.approve": instance("manage_integrations"),
  "hosting.settings.write": instance("manage_instance_settings"),
  "servers.accept": instance("manage_servers"),
};

/** Permissions that touch no Deplo resource: the Judge checks them against the manifest alone. */
export const EXTENSION_ONLY_PERMISSIONS = [
  "storage.read",
  "storage.write",
  "cron",
  "ui.toast",
  "net.fetch.approved",
] as const;

/** The same, with a parameter after a colon: `net.fetch: hooks.slack.com`. */
export const PARAMETRIZED_PERMISSIONS = [
  "net.fetch",
  "net.fetch.configurable",
  "events.subscribe",
  "ui.slot",
] as const;

export function isExtensionAction(name: string): name is ExtensionAction {
  return Object.hasOwn(EXTENSION_ACTIONS, name);
}

export function isInstanceAction(name: string): name is InstanceAction {
  return Object.hasOwn(INSTANCE_ACTIONS, name);
}
