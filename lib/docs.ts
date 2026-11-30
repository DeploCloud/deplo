export const DOCS_BASE = "https://deplo.build/docs";

export const DOCS = {
  "docs.home": "",

  "install.overview": "getting-started/install",

  "projects.overview": "concepts/apps-projects-and-environments",
  "deploy.sources": "guides/deploy",
  "deploy.trace": "concepts/what-happens-on-a-deploy",
  "deploy.queue": "concepts/what-happens-on-a-deploy#it-waits-for-a-slot",
  "deploy.screenshot": "concepts/what-happens-on-a-deploy#a-picture-is-taken",
  "deploy.zeroDowntime":
    "concepts/what-happens-on-a-deploy#zero-downtime-deploys",
  "deploy.replicas": "advanced/replicas",
  "deploy.fromGit": "guides/deploy/from-git",
  "deploy.newRepos": "guides/deploy/from-git#new-repositories-on-the-overview",
  "deploy.dockerImage": "guides/deploy/docker-image",
  "deploy.fromTemplate": "guides/deploy/from-template",
  "deploy.button": "guides/deploy/deploy-button",

  "security.updates": "guides/observability/security-updates",
  "security.updatesPrivacy":
    "guides/observability/security-updates#what-deplo-sends",

  "build.settings": "guides/releases/build-settings",
  "build.methods": "guides/releases/build-settings#build-methods",
  "build.fields": "guides/releases/build-settings#the-fields",
  "build.port":
    "guides/releases/build-settings#the-port-is-the-one-people-get-wrong",
  "build.cache": "guides/releases/build-settings#build-cache",
  "build.advanced": "guides/releases/build-settings#build-cache",
  "build.serversHowItWorks": "advanced/build-servers",

  "releases.autoDeploy": "guides/releases/automatic-deployments",
  "releases.trigger": "guides/releases/automatic-deployments#set-the-trigger",
  "releases.submodules":
    "guides/releases/automatic-deployments#optional-submodules-and-watch-paths",
  "releases.watchPaths":
    "guides/releases/automatic-deployments#optional-submodules-and-watch-paths",
  "releases.deployHook":
    "guides/releases/automatic-deployments#the-deploy-hook",
  "releases.rollbacks": "guides/releases/rollbacks",
  "releases.rollbackRetention": "guides/releases/rollbacks#retention",

  "git.providers": "guides/git-providers",
  "git.unlocks": "guides/git-providers#what-each-connection-unlocks",
  "git.github": "guides/git-providers/github",
  "git.githubRepos":
    "guides/git-providers/github#approve-and-pick-repositories",
  "git.connectionType":
    "guides/git-providers/git-connections#pick-the-type-and-fill-in-the-details",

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
  "domains.automaticDnsCluster":
    "guides/networking/automatic-dns#an-app-on-a-cluster",
  "domains.automaticDnsDeletes":
    "guides/networking/automatic-dns#what-deplo-deletes",
  "domains.security":
    "guides/networking/domains-and-https#security-headers-and-cors",
  "domains.dnsRecord": "getting-started/add-a-domain#create-an-a-record",
  "domains.noDomainYet": "getting-started/add-a-domain#no-domain-yet",
  "certificates.custom": "advanced/custom-certificates",
  "certificates.customInstall":
    "advanced/custom-certificates#add-a-certificate",
  "certificates.teams": "advanced/custom-certificates#share-it-with-teams",

  "previews.overview": "guides/networking/pull-request-previews",
  "previews.turnOn": "guides/networking/pull-request-previews#turn-it-on",
  "previews.settings": "guides/networking/pull-request-previews#settings",
  "previews.forksAndSecrets":
    "guides/networking/pull-request-previews#the-two-rules-about-forks",
  "previews.limit": "guides/networking/pull-request-previews#over-the-limit",

  "env.overview": "guides/config/environment-variables",
  "env.types": "guides/config/environment-variables#name-it-and-set-the-type",
  "env.notes": "guides/config/environment-variables#add-a-note",
  "env.example":
    "guides/config/environment-variables#variables-from-envexample",
  "env.allApps": "guides/config/environment-variables#see-everything-at-once",
  "env.previewOverrides":
    "guides/config/environment-variables#preview-overrides",
  "env.shared": "guides/config/shared-variables",
  "env.sharedTeams": "guides/config/shared-variables#set-availability",

  "databases.overview": "guides/data/databases",
  "databases.engine": "guides/data/databases#pick-the-engine",
  "databases.password": "guides/data/databases#set-the-password",
  "databases.hostPort": "guides/data/databases#optional-host-port",
  "databases.connect": "guides/data/databases#connect-an-app-to-it",
  "databases.lifecycle":
    "guides/data/databases#actions-and-which-ones-delete-data",
  "databases.settings": "guides/data/databases#settings",
  "databases.move": "guides/data/databases#move-a-database-to-another-server",

  "backups.overview": "guides/data/backups-and-restore",
  "backups.destinations": "guides/data/backups-and-restore#add-a-destination",
  "backups.recoveryKey":
    "guides/data/backups-and-restore#save-the-recovery-key",
  "backups.schedule": "guides/data/backups-and-restore#schedule-a-backup",
  "backups.retention": "guides/data/backups-and-restore#set-retention",
  "backups.restore": "guides/data/backups-and-restore#restore",

  "ports.published": "advanced/published-ports",
  "ports.publishedRules": "advanced/published-ports#the-rules",

  "storage.overview": "guides/data/persistent-storage",
  "storage.move":
    "guides/data/persistent-storage#move-an-app-to-another-server",
  "storage.source": "guides/data/persistent-storage#fill-the-source",
  "storage.mountPath": "guides/data/persistent-storage#set-the-mount-path",
  "storage.container":
    "guides/data/persistent-storage#optional-pick-a-container",
  "storage.bindOptions": "guides/data/persistent-storage#bind-options",

  "logs.overview": "guides/observability/logs",
  "logs.where": "guides/observability/logs#where-to-look",
  "logs.retention": "guides/observability/logs#retention",
  "health.overview": "guides/observability/health-checks",
  "health.timings": "guides/observability/health-checks#turn-one-on",
  "health.verdict": "guides/observability/health-checks#reading-the-result",
  "monitoring.overview": "guides/observability/monitoring",
  "monitoring.saveMetrics":
    "guides/observability/monitoring#save-metrics-on-server",
  "notifications.overview": "guides/observability/notifications-and-alerts",
  "notifications.channels":
    "guides/observability/notifications-and-alerts#channels",
  "notifications.events":
    "guides/observability/notifications-and-alerts#pick-what-each-channel-is-told-about",
  "cron.overview": "guides/observability/cron-jobs",
  "cron.turnOn": "guides/observability/cron-jobs#turn-it-on",
  "cron.create": "guides/observability/cron-jobs#create-a-job",
  "cron.history": "guides/observability/cron-jobs#reading-the-run-history",
  "console.overview": "guides/observability/console",

  "team.overview": "guides/team",
  "team.members": "guides/team/members",
  "team.registrationLink": "guides/team/members#get-the-link",
  "team.limitedAccess": "guides/team/members#roles-and-limited-access",
  "team.activity": "guides/team/activity",
  "team.transfers": "guides/team/transfers",
  "team.security": "guides/team/account-security",
  "team.password": "guides/team/account-security#change-your-password",
  "team.twoFactor": "guides/team/account-security#two-factor-authentication",
  "team.passkeys": "guides/team/account-security#passkeys",
  "team.sessions": "guides/team/account-security#devices",
  "team.requireTwoFactor":
    "guides/team/account-security#when-your-team-requires-two-factor",

  "roles.overview": "guides/roles-and-permissions",
  "roles.floorCeiling":
    "guides/roles-and-permissions#the-floor-and-the-ceiling",
  "roles.build": "guides/roles-and-permissions/roles",
  "roles.capabilities": "guides/roles-and-permissions/roles#tick-capabilities",
  "roles.sensitive":
    "guides/roles-and-permissions/roles#mind-the-sensitive-ones",
  "roles.folderGrant":
    "guides/roles-and-permissions/folder-shares#choose-the-grant",
  "capabilities.reference": "reference/capabilities",

  "servers.overview": "operations/servers",
  "servers.add": "operations/servers/add-a-server",
  "servers.address": "operations/servers/add-a-server#name-it",
  "servers.connectedFrom":
    "operations/servers/add-a-server#where-it-connects-from",
  "servers.role": "operations/servers/add-a-server#choose-what-its-for",
  "servers.readiness":
    "operations/servers/add-a-server#check-it-before-you-trust-it",
  "servers.teams": "operations/servers/add-a-server#let-teams-use-it",
  "servers.anotherDeplo":
    "operations/servers/add-a-server#a-machine-that-ran-another-deplo",
  "servers.cleanup": "operations/servers/cleanup",
  "servers.cleanupScopes": "operations/servers/cleanup#what-gets-cleaned",
  "servers.cleanupSettings": "operations/servers/cleanup#settings",
  "servers.remove": "operations/remove-a-server-or-uninstall",
  "servers.maintenance": "operations/servers/maintenance-and-advanced",
  "servers.advanced": "operations/servers/maintenance-and-advanced#advanced",
  "servers.generatedAddresses":
    "operations/servers/maintenance-and-advanced#addresses",
  "clusters.moveToServer":
    "operations/clusters/manage-servers#move-to-one-server",
  "clusters.removing": "operations/clusters/manage-servers#remove-a-server",
  "clusters.deleting": "operations/clusters/manage-servers#delete-a-cluster",
  "clusters.overview": "operations/clusters",
  "clusters.teams": "operations/clusters#let-teams-use-it",
  "clusters.failover": "operations/clusters/failover",
  "clusters.leader":
    "operations/clusters/leader#run-the-leader-on-another-server",
  "clusters.databases": "operations/clusters/databases",
  "clusters.appData": "operations/clusters/apps-with-stored-data",
  "clusters.standby": "operations/clusters/standby-copy",
  "clusters.addresses": "operations/clusters/addresses",
  "clusters.answerEverywhere":
    "operations/clusters/addresses#answer-on-every-server",
  "clusters.answerLimits": "operations/clusters/addresses#what-it-costs",
  "clusters.dnsZone": "operations/clusters/dns-zone",
  "clusters.dnsZoneDelegate": "operations/clusters/dns-zone#delegate-the-zone",
  "clusters.dnsZoneDomains":
    "operations/clusters/dns-zone#point-a-domain-at-it",
  "clusters.dnsZoneApex": "operations/clusters/dns-zone#a-bare-domain",
  "clusters.dnsZoneCloudflare":
    "operations/clusters/dns-zone#dns-at-cloudflare",
  "clusters.dnsZoneConnected":
    "operations/clusters/dns-zone#a-domain-connected-to-deplo",
  "clusters.dnsZoneNearest":
    "operations/clusters/dns-zone#nearest-servers-first",
  "clusters.dnsZoneCertificates": "operations/clusters/dns-zone#certificates",
  "clusters.dnsZoneCertCname":
    "operations/clusters/dns-zone#a-name-outside-the-zone",
  "clusters.dnsZoneTimes":
    "operations/clusters/dns-zone#how-fast-a-stopped-server-leaves",
  "clusters.privateNetwork": "operations/clusters/private-network",
  "clusters.privateNetworkPaths":
    "operations/clusters/private-network#direct-or-relayed",
  "clusters.replicas":
    "operations/clusters/replicas-and-architectures#replicas-across-servers",
  "clusters.updates": "operations/clusters/leader#updates",
  "clusters.cloudflareToken":
    "operations/clusters/leader#when-cloudflare-refuses-deplos-token",
  "clusters.failoverSwitch": "operations/clusters#turn-failover-off",
  "clusters.replication": "operations/clusters/replication",
  "clusters.replicationSwitch": "operations/clusters/replication#turn-it-on",
  "clusters.loadBalancing": "operations/clusters/load-balancing",
  "clusters.loadBalancingServerBack":
    "operations/clusters/load-balancing#a-server-that-comes-back",
  "clusters.architectures":
    "operations/clusters/replicas-and-architectures#mix-arm-and-x86-servers",
  "registries.overview": "operations/servers/container-registries",
  "registries.add": "operations/servers/container-registries#add-one",

  "compose.overview": "advanced/compose-apps",
  "network.isolation": "advanced/network-isolation",
  "network.isolationClash": "advanced/network-isolation#two-stacks-one-name",
  "network.isolationSweep":
    "advanced/network-isolation#migrate-existing-instances",
  "compose.differences": "advanced/compose-apps#how-compose-apps-differ",
  "compose.flags": "advanced/compose-apps#extra-flags",
  "resources.overview": "advanced/resource-limits",
  "resources.core": "advanced/resource-limits#the-two-that-matter",
  "resources.advanced": "advanced/resource-limits#advanced-limits",
  "hostAccess.gated": "advanced/host-access-and-privileges#what-is-gated",
  "hostAccess.ports":
    "advanced/host-access-and-privileges#publishing-a-port-is-a-separate-grant",
  "hostAccess.grant": "advanced/host-access-and-privileges#how-to-grant-it",

  "tokens.overview": "advanced/api-tokens-and-oauth",
  "tokens.capabilities": "advanced/api-tokens-and-oauth#tick-capabilities",
  "tokens.scope":
    "advanced/api-tokens-and-oauth#scope-and-the-rule-that-surprises-people",
  "tokens.expiry": "advanced/api-tokens-and-oauth#expiry",
  "tokens.reroll": "advanced/api-tokens-and-oauth#reroll-a-token",
  "tokens.oauth": "advanced/api-tokens-and-oauth#connected-clients-and-oauth",
  "mcp.overview": "guides/mcp-server",
  "mcp.connect": "guides/mcp-server#connect-an-agent",
  "mcp.clients": "guides/mcp-server#see-and-revoke-what-is-connected",

  "instance.admin": "operations/instance-administration",
  "instance.users": "operations/instance-administration#users",
  "instance.owner": "operations/instance-administration#instance-owner",
  "instance.usageReports": "operations/anonymous-usage-statistics",
  "instance.experiments": "operations/experiments",
  "panel.address": "operations/panel-address-and-certificates",
  "panel.backupAddress":
    "operations/panel-address-and-certificates#turn-the-backup-address-off",
  "panel.https":
    "operations/panel-address-and-certificates#https-is-not-optional",
  "panel.certEmail":
    "operations/panel-address-and-certificates#the-certificate-account-email",
  "panel.tunnel": "operations/cloudflare-tunnel",
  "upgrade.overview": "operations/update",
  "upgrade.releases": "operations/update#release-history",
  "upgrade.canary": "operations/update#stable-or-canary-releases",
  "upgrade.log": "operations/update#update-log",
  "upgrade.automatic": "operations/update#automatic-updates",
  "deplo.move": "operations/move-deplo",

  "migration.takeover": "migrations",
  "migration.dokploy": "migrations/move-from-dokploy",
  "migration.coolify": "migrations/move-from-coolify",
  "migration.run": "migrations/move-from-dokploy#run-the-migration",
  "migration.source": "migrations/move-from-dokploy#on-every-source-machine",
  "migration.people": "migrations/move-from-dokploy#run-the-migration",
  "migration.changes": "migrations/move-from-dokploy#what-changes-on-the-way",
  "migration.coolify.run": "migrations/move-from-coolify#run-the-migration",
  "migration.coolify.source":
    "migrations/move-from-coolify#on-every-source-machine",
  "migration.coolify.people": "migrations/move-from-coolify#run-the-migration",
  "migration.coolify.changes":
    "migrations/move-from-coolify#what-changes-on-the-way",
  "migration.deplo": "migrations/move-from-another-deplo",
  "migration.deplo.run": "migrations/move-from-another-deplo#run-the-migration",
  "migration.deplo.source":
    "migrations/move-from-another-deplo#before-you-start",
  "migration.deplo.people":
    "migrations/move-from-another-deplo#run-the-migration",
  "migration.deplo.changes":
    "migrations/move-from-another-deplo#what-changes-on-the-way",
} as const;

export type DocsTopic = keyof typeof DOCS;

export function docsUrl(topic: DocsTopic) {
  const path = DOCS[topic];
  return path ? `${DOCS_BASE}/${path}` : DOCS_BASE;
}
