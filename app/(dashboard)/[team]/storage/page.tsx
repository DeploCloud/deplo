import { getFormatter, getTranslations } from "next-intl/server";
import { withLogoSrc } from "@/lib/apps/logo-src";
import { listDatabases } from "@/lib/data/databases/rows";
import { databaseSecurityCounts } from "@/lib/data/security-updates/read";
import { ensureDefaultDestination } from "@/lib/data/destinations/create";
import {
  destinationWhere,
  toDestinationOption,
} from "@/lib/data/destinations/dto";
import { listDestinations } from "@/lib/data/destinations/listing";
import { listBackups } from "@/lib/data/backups/schedules";
import {
  listServerChoices,
  listServersForCurrentTeam,
} from "@/lib/data/servers/roster";
import { isDeploHostServer } from "@/lib/deploy/domains";
import { listApps } from "@/lib/data/apps/listing";
import { listAllEnvironmentsForTeam } from "@/lib/data/environments";
import {
  requireActiveTeamId,
  canExposePorts,
  hasCapability,
  isInstanceAdmin,
  reachesWholeTeam,
} from "@/lib/membership";
import { capsServerChoice } from "@/lib/data/team-lifecycle/ceiling";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import {
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { StorageTabs } from "@/components/storage/storage-tabs";
import { Badge } from "@/components/ui/badge";
import { CreateDatabase } from "@/components/storage/create-database";
import { dedicatedIpHint } from "@/lib/data/quotas/quota";
import { instanceAdminNames } from "@/lib/data/members/instance-admins";
import { DatabasesGrid } from "@/components/storage/databases-grid";
import { CreateDestination } from "@/components/storage/create-destination";
import { DestinationsView } from "@/components/storage/destinations-view";
import { CreateBackup } from "@/components/storage/create-backup";
import { BackupsView } from "@/components/storage/backups-view";
import {
  PendingCreateProvider,
  PendingList,
} from "@/components/shared/pending-create";
import { StorageLockedArt } from "@/components/art/access";
import {
  NoBackupsScheduledArt,
  NoDatabasesArt,
  NoDestinationsArt,
} from "@/components/art/data";
import { getLocale } from "next-intl/server";
import { localizeErrorText } from "@/lib/i18n/error-match";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("storage") };
}

export default async function StoragePage(props: PageProps<"/[team]/storage">) {
  const { new: newParam } = await props.searchParams;
  const newKind = Array.isArray(newParam) ? newParam[0] : newParam;
  const wantsDestination = newKind === "destination" || newKind === "s3";
  const autoOpenDatabase = newKind === "database";
  const autoOpenBackup = newKind === "backup";
  const initialTab = wantsDestination
    ? "destinations"
    : newKind === "backup"
      ? "backups"
      : "databases";
  const t = await getTranslations("databases.storage");
  const tn = await getTranslations("shell.nav.label");

  if (!(await reachesWholeTeam())) {
    const to = await getTranslations("shared.outsideAccess");
    return (
      <div className="space-y-6">
        <PageHeader
          docs="databases.overview"
          title={tn("storage")}
          description={t("lockedDescription")}
        />
        <EmptyState
          graphic={<StorageLockedArt />}
          title={to("title")}
          docs="roles.floorCeiling"
          description={t("outsideDescription")}
        />
      </div>
    );
  }

  await ensureDefaultDestination();

  const locale = await getLocale();
  const [
    databases,
    destinations,
    backups,
    servers,
    services,
    mayExposePorts,
    canManageDatabases,
    canControlDatabases,
    canDeleteDatabases,
    canMoveDatabases,
    canRevealSecrets,
    canCreateDatabase,
    canManageDestinations,
    canManageBackups,
    canRestoreBackups,
    mayUseCustomPath,
    serverChoices,
    environments,
    deploPicks,
  ] = await Promise.all([
    listDatabases().then((rows) => withLogoSrc("database", rows)),
    listDestinations().then((rows) =>
      rows.map((d) => ({
        ...d,
        lastTestError:
          d.lastTestError && localizeErrorText(locale, d.lastTestError),
      })),
    ),
    listBackups(),
    listServersForCurrentTeam(),
    listApps().then((rows) => withLogoSrc("app", rows)),
    canExposePorts(),
    hasCapability("configure_databases"),
    hasCapability("control_databases"),
    hasCapability("delete_databases"),
    hasCapability("move_databases"),
    hasCapability("reveal_secrets"),
    hasCapability("create_databases"),
    hasCapability("manage_backup_destinations"),
    hasCapability("manage_backups"),
    hasCapability("restore_backups"),
    isInstanceAdmin(),
    listServerChoices(),
    listAllEnvironmentsForTeam(),
    requireActiveTeamId().then(capsServerChoice),
  ]);

  const needsDedicatedIp = await dedicatedIpHint(
    await requireActiveTeamId(),
    mayExposePorts,
  );
  const provisioned = new Set(
    servers.filter((s) => s.agent?.certFingerprint).map((s) => s.id),
  );
  const dbServers = serverChoices
    .filter((c) => provisioned.has(c.id))
    .map((c) => ({ id: c.id, name: c.name, isDeploHost: c.isDeploHost }));
  const [dbSecurity, admins] = await Promise.all([
    databaseSecurityCounts(databases.map((d) => d.id)),
    mayUseCustomPath || dbServers.length > 0 ? [] : instanceAdminNames(),
  ]);
  const format = await getFormatter();
  const tc = await getTranslations("databases.create");
  const tp = await getTranslations("permissions.caps");
  const noServerHint = mayUseCustomPath
    ? tc("addServerFirst")
    : admins.length > 0
      ? t("askAdminNamed", {
          names: format.list(admins.slice(0, 3), { type: "disjunction" }),
        })
      : t("askAdmin");
  const dbEnvironments = environments.map((e) => ({
    id: e.id,
    name: e.name,
    projectId: e.projectId,
    projectName: e.projectName,
    projectColor: e.projectColor,
  }));
  const serverNames = Object.fromEntries(servers.map((s) => [s.id, s.name]));
  const destinationServers = servers
    .filter((s) => Boolean(s.agent?.certFingerprint) && !s.importOnly)
    .map((s) => ({
      id: s.id,
      name: s.name,
      storageOnly: s.storageOnly,
      isDeploHost: isDeploHostServer(s),
    }));

  const createBackupProps = {
    databases: databases.map((d) => ({
      id: d.id,
      name: d.name,
      detail: d.type,
      type: d.type,
      logo: d.logo,
      serverId: d.serverId,
    })),
    services: services.map((p) => ({
      id: p.id,
      name: p.name,
      detail: p.slug,
      logo: p.logo,
      serverId: p.serverId,
    })),
    destinations: destinations.map(toDestinationOption),
    canCreate: canManageBackups,
    canTestDestinations: canManageDestinations,
    autoOpen: autoOpenBackup,
  };

  return (
    <div className="space-y-3">
      <PageHeader
        docs="databases.overview"
        title={tn("storage")}
        description={t("description")}
      />

      <StorageTabs defaultTab={initialTab}>
        <UnderlineTabsList>
          <UnderlineTabsTrigger value="databases">
            {t("tabs.databases")}
            <Badge variant="muted" className="ml-2">
              {databases.length}
            </Badge>
          </UnderlineTabsTrigger>
          <UnderlineTabsTrigger value="destinations">
            {t("tabs.destinations")}
            <Badge variant="muted" className="ml-2">
              {destinations.length}
            </Badge>
          </UnderlineTabsTrigger>
          <UnderlineTabsTrigger value="backups">
            {t("tabs.backups")}
            <Badge variant="muted" className="ml-2">
              {backups.length}
            </Badge>
          </UnderlineTabsTrigger>
        </UnderlineTabsList>

        <TabsContent value="databases" className="space-y-4">
          <PendingCreateProvider count={databases.length}>
            <PendingList
              empty={databases.length === 0}
              emptyState={
                <EmptyState
                  graphic={<NoDatabasesArt />}
                  title={t("empty.databasesTitle")}
                  docs="databases.overview"
                  description={
                    canCreateDatabase && dbServers.length === 0
                      ? t("empty.databasesNoServer", { hint: noServerHint })
                      : canCreateDatabase
                        ? t("empty.databasesCreate")
                        : t("empty.databasesNoPermission", {
                            permission: tp("create_databases.label"),
                          })
                  }
                  action={
                    canCreateDatabase ? (
                      <CreateDatabase
                        serverChoice={!deploPicks}
                        servers={dbServers}
                        environments={dbEnvironments}
                        canCreate={canCreateDatabase}
                        canExposePorts={mayExposePorts}
                        needsDedicatedIp={needsDedicatedIp}
                        autoOpen={autoOpenDatabase}
                        noServerHint={noServerHint}
                        size="sm"
                      />
                    ) : undefined
                  }
                />
              }
            >
              <DatabasesGrid
                databases={databases.map((d) => ({
                  ...d,
                  securityUpdates: dbSecurity.get(d.id),
                }))}
                serverNames={serverNames}
                environments={dbEnvironments}
                canConfigure={canManageDatabases}
                canMove={canMoveDatabases}
                canReorder={canManageDatabases}
                canReveal={canRevealSecrets}
                canControl={canControlDatabases}
                canDelete={canDeleteDatabases}
                createButton={
                  <CreateDatabase
                    serverChoice={!deploPicks}
                    servers={dbServers}
                    environments={dbEnvironments}
                    canCreate={canCreateDatabase}
                    canExposePorts={mayExposePorts}
                    needsDedicatedIp={needsDedicatedIp}
                    autoOpen={autoOpenDatabase}
                    noServerHint={noServerHint}
                  />
                }
              />
            </PendingList>
          </PendingCreateProvider>
        </TabsContent>

        <TabsContent value="destinations" className="space-y-4">
          <PendingCreateProvider count={destinations.length}>
            <PendingList
              empty={destinations.length === 0}
              emptyState={
                <EmptyState
                  graphic={<NoDestinationsArt />}
                  title={t("empty.destinationsTitle")}
                  docs="backups.destinations"
                  description={
                    canManageDestinations
                      ? t("empty.destinationsCreate")
                      : t("empty.destinationsNoPermission", {
                          permission: tp("manage_backup_destinations.label"),
                        })
                  }
                  action={
                    canManageDestinations ? (
                      <CreateDestination
                        canCreate={canManageDestinations}
                        servers={destinationServers}
                        isInstanceAdmin={mayUseCustomPath}
                        autoOpen={wantsDestination}
                        size="sm"
                      />
                    ) : undefined
                  }
                />
              }
            >
              <DestinationsView
                destinations={destinations.map((dest) => ({
                  ...dest,
                  where: destinationWhere(dest),
                  freeBytes: dest.lastFreeBytes,
                  totalBytes: dest.lastTotalBytes,
                  encrypted: Boolean(dest.ageRecipient),
                }))}
                canManage={canManageDestinations}
                createButton={
                  <CreateDestination
                    canCreate={canManageDestinations}
                    servers={destinationServers}
                    isInstanceAdmin={mayUseCustomPath}
                    autoOpen={wantsDestination}
                  />
                }
              />
            </PendingList>
          </PendingCreateProvider>
        </TabsContent>

        <TabsContent value="backups" className="space-y-4">
          {backups.length === 0 ? (
            <EmptyState
              graphic={<NoBackupsScheduledArt />}
              title={t("empty.backupsTitle")}
              docs="backups.schedule"
              description={
                canManageBackups
                  ? t("empty.backupsCreate")
                  : t("empty.backupsNoPermission", {
                      permission: tp("manage_backups.label"),
                    })
              }
              action={
                canManageBackups ? (
                  <CreateBackup {...createBackupProps} size="sm" />
                ) : undefined
              }
            />
          ) : (
            <BackupsView
              backups={backups}
              destinations={destinations.map(toDestinationOption)}
              canManage={canManageBackups}
              canRestore={canRestoreBackups}
              canTestDestinations={canManageDestinations}
              createButton={<CreateBackup {...createBackupProps} />}
            />
          )}
        </TabsContent>
      </StorageTabs>
    </div>
  );
}
