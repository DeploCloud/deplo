import { DEFAULT_LOCALE, type Locale } from "./i18n/locales";
import { docsLocale } from "./i18n/docs-locales";

export const DOCS_BASE = "https://deplo.build/docs";

export const DOCS = {
  "docs.home": "",

  "install.overview": "getting-started/install",

  "projects.overview": "concepts/apps-projects-and-environments",
  "deploy.sources": "guides/deploy",
  "deploy.trace": "guides/deploy#read-the-build-log",
  "deploy.queue": "operations/servers/settings#change-a-setting",
  "deploy.screenshot": "guides/configure/build-settings#deployment-screenshots",
  "deploy.replicas":
    "guides/configure/resources-and-replicas#run-several-replicas",
  "deploy.fromGit": "guides/deploy/from-git",
  "deploy.newRepos": "guides/deploy/from-git#deploy-a-repository",
  "deploy.dockerImage": "guides/deploy/docker-image",
  "deploy.appStore": "guides/deploy/app-store",
  "store.updates": "guides/deploy/app-store#automatic-updates",
  "store.goBack": "guides/deploy/app-store#go-back",
  "store.customize": "guides/deploy/app-store#customize",
  "deploy.button": "guides/deploy/deploy-button",
  "deploy.upload": "guides/deploy/upload-code",

  "security.updates": "guides/observability/security-updates",
  "security.updatesPrivacy":
    "operations/anonymous-usage-statistics#security-updates",

  "build.settings": "guides/configure/build-settings",
  "build.methods": "guides/configure/build-settings#build-methods",
  "build.fields": "guides/configure/build-settings#change-a-build-setting",
  "build.port": "guides/configure/build-settings#the-port",
  "build.cache": "guides/configure/build-settings#build-cache",
  "build.advanced": "guides/configure/build-settings#build-cache",
  "build.serversHowItWorks": "operations/servers/build-servers",

  "releases.autoDeploy": "guides/configure/automatic-deployments",
  "releases.trigger": "guides/configure/automatic-deployments#pick-the-trigger",
  "releases.submodules":
    "guides/configure/automatic-deployments#deploy-on-push",
  "releases.watchPaths": "guides/configure/automatic-deployments#watch-paths",
  "releases.deployHook":
    "guides/configure/automatic-deployments#deploy-from-ci-with-a-deploy-hook",
  "releases.rollbacks": "guides/configure/rollbacks",
  "releases.rollbackRetention": "guides/configure/rollbacks#rollbacks-kept",

  "git.providers": "guides/deploy/from-git",
  "git.unlocks": "guides/deploy/from-git#connect-your-git-host",
  "git.github": "guides/deploy/from-git",
  "git.githubRepos": "guides/deploy/from-git#connect-your-git-host",
  "git.connectionType": "guides/deploy/from-git#connect-your-git-host",

  "domains.overview": "guides/networking/domains-and-https",
  "domains.dnsStates": "guides/networking/domains-and-https#dns-states",
  "domains.certificates": "guides/networking/domains-and-https#certificates",
  "domains.pathRouting": "guides/networking/domains-and-https#path-routing",
  "domains.redirects": "guides/networking/domains-and-https#redirects",
  "domains.automaticDns": "guides/networking/automatic-dns",
  "domains.automaticDnsConnect":
    "guides/networking/automatic-dns#connect-a-domain",
  "domains.automaticDnsAccess":
    "guides/networking/automatic-dns#who-can-use-it",
  "domains.automaticDnsAdd": "guides/networking/automatic-dns#add-a-domain",
  "domains.automaticDnsTunnel":
    "guides/networking/automatic-dns#cloudflare-tunnel",
  "domains.automaticDnsProxy":
    "guides/networking/automatic-dns#cloudflare-proxy",
  "domains.automaticDnsDeletes":
    "guides/networking/automatic-dns#what-deplo-deletes",
  "domains.security":
    "guides/networking/domains-and-https#security-headers-and-cors",
  "domains.noDomainYet": "getting-started/add-a-domain#no-domain-yet",
  "domains.basicAuth": "guides/networking/domains-and-https#http-basic-auth",
  "certificates.custom": "operations/panel-address-and-certificates",
  "certificates.customInstall":
    "operations/panel-address-and-certificates#add-a-certificate",
  "certificates.teams":
    "operations/panel-address-and-certificates#share-it-with-teams",

  "previews.overview": "guides/networking/pull-request-previews",
  "previews.turnOn": "guides/networking/pull-request-previews#turn-it-on",
  "previews.settings": "guides/networking/pull-request-previews#settings",
  "previews.forksAndSecrets":
    "guides/networking/pull-request-previews#fork-pull-requests",
  "previews.limit": "guides/networking/pull-request-previews#settings",

  "env.overview": "guides/configure/environment-variables",
  "env.types": "guides/configure/environment-variables#plain-and-secret",
  "env.notes": "guides/configure/environment-variables#add-variables",
  "env.example": "guides/configure/environment-variables#good-to-know",
  "env.allApps": "guides/configure/environment-variables",
  "env.previewOverrides":
    "guides/configure/environment-variables#which-value-wins",
  "env.shared": "guides/configure/environment-variables",

  "databases.overview": "guides/data/databases",
  "databases.engine": "guides/data/databases#pick-the-engine",
  "databases.password": "guides/data/databases#set-the-password",
  "databases.hostPort": "guides/data/databases#optional-host-port",
  "databases.connect": "guides/data/databases#connect-an-app-to-it",
  "databases.lifecycle":
    "guides/data/databases#actions-and-which-ones-delete-data",
  "databases.settings": "guides/data/databases#settings",
  "databases.move": "guides/configure/move#move-a-database-to-another-server",

  "backups.overview": "guides/data/backups-and-restore",
  "backups.destinations": "guides/data/backups-and-restore#add-a-destination",
  "backups.recoveryKey":
    "guides/data/backups-and-restore#save-the-recovery-key",
  "backups.schedule": "guides/data/backups-and-restore#schedule-a-backup",
  "backups.retention": "guides/data/backups-and-restore#set-keep",
  "backups.restore": "guides/data/backups-and-restore#restore",

  "ports.published": "guides/networking/published-ports",

  "storage.overview": "guides/configure/storage",
  "storage.move": "guides/configure/move#move-an-app-to-another-server",
  "storage.source": "guides/configure/storage#fill-in-the-source",
  "storage.mountPath": "guides/configure/storage#set-the-path-inside-the-app",
  "storage.container": "guides/configure/storage#set-the-path-inside-the-app",

  "logs.overview": "guides/observability/logs",
  "logs.where": "guides/observability/logs#where-to-look",
  "logs.retention": "operations/instance-administration#instance-settings",
  "instance.history": "operations/instance-administration#instance-settings",
  "health.overview": "guides/configure/health-checks",
  "monitoring.overview": "guides/observability/monitoring",
  "monitoring.saveMetrics":
    "operations/instance-administration#instance-settings",
  "notifications.overview": "guides/observability/notifications-and-alerts",
  "notifications.channels":
    "guides/observability/notifications-and-alerts#add-a-channel",
  "notifications.events":
    "guides/observability/notifications-and-alerts#pick-what-each-channel-is-told-about",
  "cron.overview": "guides/configure/cron-jobs",
  "cron.turnOn": "guides/configure/cron-jobs#turn-it-on",
  "cron.create": "guides/configure/cron-jobs#create-a-job",
  "cron.history": "guides/configure/cron-jobs#see-if-it-worked",
  "console.overview": "guides/observability/console",

  "team.overview": "guides/team/members",
  "team.members": "guides/team/members",
  "team.registrationLink": "guides/team/members#get-the-link",
  "team.limitedAccess": "guides/team/members#roles",
  "team.activity": "guides/team/activity",
  "team.transfers": "guides/configure/move#move-to-another-team",
  "team.security": "guides/team/account-security",
  "team.password": "guides/team/account-security#change-your-password",
  "team.twoFactor": "guides/team/account-security#two-factor-authentication",
  "team.passkeys": "guides/team/account-security#passkeys",
  "team.sessions": "guides/team/account-security#devices",
  "team.requireTwoFactor":
    "guides/team/account-security#when-your-team-requires-two-factor",
  "team.preferences": "guides/team/account-security",

  "roles.overview": "guides/team/members",
  "roles.floorCeiling": "guides/team/members#roles",
  "roles.build": "guides/team/members",
  "roles.capabilities": "guides/team/members#tick-the-permissions",
  "roles.sensitive": "guides/team/members#tick-the-permissions",
  "roles.folderGrant":
    "guides/team/members#pick-the-person-and-what-they-can-do",
  "capabilities.reference": "reference/capabilities",

  "troubleshooting.deploys": "troubleshooting/deploys-and-builds",
  "troubleshooting.appUnread":
    "troubleshooting/deploys-and-builds#the-app-page-says-it-could-not-check",
  "troubleshooting.backups":
    "troubleshooting/databases-and-backups#a-backup-fails",
  "troubleshooting.dns":
    "troubleshooting/domains-and-tls#dns-is-pending-or-misconfigured",
  "troubleshooting.signIn":
    "troubleshooting/sign-in-and-access#you-cannot-sign-in",
  "troubleshooting.serverOffline":
    "troubleshooting/servers-and-agents#a-server-is-offline",
  "troubleshooting.serverDisk":
    "troubleshooting/servers-and-agents#the-disk-is-almost-full",
  "troubleshooting.serverMemory":
    "troubleshooting/servers-and-agents#a-server-is-low-on-memory",
  "troubleshooting.serverBusy":
    "troubleshooting/servers-and-agents#a-server-is-very-busy",

  "servers.overview": "operations/servers/settings",
  "servers.add": "operations/servers/add-a-server",
  "servers.role": "operations/servers/add-a-server#choose-a-server-type",
  "servers.readiness": "operations/servers/add-a-server#check-readiness",
  "servers.teams": "operations/servers/add-a-server#let-teams-use-it",
  "servers.remove": "operations/remove-a-server-or-uninstall",
  "servers.cleanup": "operations/servers/cleanup",
  "servers.requirements": "reference/server-requirements",
  "servers.maintenance": "operations/servers/settings#server-actions",
  "servers.advanced": "operations/servers/settings#server-actions",
  "servers.generatedAddresses":
    "operations/servers/settings#free-domains-point-at",
  "registries.overview": "guides/deploy/docker-image",
  "registries.add": "guides/deploy/docker-image#private-images",

  "compose.overview": "guides/deploy/compose",
  "network.isolation":
    "concepts/apps-projects-and-environments#which-apps-can-reach-each-other",
  "network.isolationClash":
    "guides/deploy/compose#what-deplo-changes-or-refuses",
  "network.isolationSweep":
    "concepts/apps-projects-and-environments#which-apps-can-reach-each-other",
  "compose.differences": "guides/deploy/compose#how-a-compose-app-differs",
  "compose.flags": "guides/deploy/compose#good-to-know",
  "resources.overview": "guides/configure/resources-and-replicas",
  "resources.core":
    "guides/configure/resources-and-replicas#set-a-memory-and-cpu-limit",
  "resources.advanced":
    "guides/configure/resources-and-replicas#advanced-limits",
  "hostAccess.gated":
    "reference/capabilities#instance-admin-and-advanced-grants",
  "hostAccess.ports": "reference/capabilities#publish-ports",
  "hostAccess.grant":
    "reference/capabilities#instance-admin-and-advanced-grants",

  "tokens.overview": "guides/integrations/api-tokens",
  "tokens.capabilities": "guides/integrations/api-tokens#check-the-permissions",
  "tokens.scope": "guides/integrations/api-tokens#set-the-expiry-and-the-scope",
  "tokens.expiry":
    "guides/integrations/api-tokens#set-the-expiry-and-the-scope",
  "tokens.reroll": "guides/integrations/api-tokens#reroll-a-token",
  "tokens.oauth":
    "guides/integrations/mcp-server#connect-claude-or-chatgpt-on-the-web",
  "mcp.overview": "guides/integrations/mcp-server",
  "mcp.connect": "guides/integrations/mcp-server#connect-an-agent",

  "extensions.overview": "guides/integrations/extensions",
  "hosting.serverSecurity":
    "hosting-providers/server-security#accept-a-server-that-is-refused",

  "instance.admin": "operations/instance-administration",
  "instance.users": "operations/instance-administration#add-a-user",
  "instance.owner": "operations/instance-administration#instance-owner",
  "instance.usageReports": "operations/anonymous-usage-statistics",
  "panel.address": "operations/panel-address-and-certificates",
  "panel.backupAddress":
    "operations/panel-address-and-certificates#panel-access-settings",
  "panel.https":
    "operations/panel-address-and-certificates#panel-access-settings",
  "panel.tunnel": "operations/cloudflare-tunnel",
  "branding.overview": "operations/branding#put-your-brand-on-the-panel",
  "branding.email": "operations/branding#send-the-instances-email",
  "branding.hide": "operations/branding#hide-deplo",
  "instance.appAddresses":
    "guides/networking/domains-and-https#app-addresses-on-your-own-domain",
  "upgrade.overview": "operations/update",
  "upgrade.releases": "operations/update#update-now",
  "upgrade.canary": "operations/update#stable-or-canary-releases",
  "upgrade.log": "operations/update#if-an-update-did-not-take",
  "upgrade.automatic": "operations/update#automatic-updates",
  "upgrade.recovery": "operations/recovery#an-update-broke-deplo",
  "deplo.move": "migrations/move-from-another-deplo",

  "migration.takeover": "migrations",
  "migration.dokploy": "migrations/move-from-dokploy",
  "migration.coolify": "migrations/move-from-coolify",
  "migration.run": "migrations#run-the-wizard",
  "migration.source": "migrations#before-you-start",
  "migration.people": "migrations#people",
  "migration.changes": "migrations/move-from-dokploy#what-needs-a-look",
  "migration.coolify.run": "migrations#run-the-wizard",
  "migration.coolify.source": "migrations#before-you-start",
  "migration.coolify.people": "migrations#people",
  "migration.coolify.changes": "migrations/move-from-coolify#what-needs-a-look",
  "migration.deplo": "migrations/move-from-another-deplo",
  "migration.deplo.run": "migrations/move-from-another-deplo",
  "migration.deplo.source": "migrations/move-from-another-deplo",
  "migration.deplo.people": "migrations/move-from-another-deplo",
  "migration.deplo.changes":
    "migrations/move-from-another-deplo#what-lands-as-what",
} as const;

export type DocsTopic = keyof typeof DOCS;

export function docsUrl(topic: DocsTopic, locale: Locale = DEFAULT_LOCALE) {
  const path = DOCS[topic];
  const segment = docsLocale(locale);
  const base = segment ? `${DOCS_BASE}/${segment}` : DOCS_BASE;
  return path ? `${base}/${path}` : base;
}
