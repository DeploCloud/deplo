// Every API break since the last stable release, with why. The release notes list them under Breaking.
// https://deplo.build/docs/api-reference/stability

const MERGED =
  "One MCP tool per settings group: `update_app_settings`, `update_database`, `cancel_deployments` (ADR-0052).";
const NOT_AGENT =
  "Not something an agent drives, so not a tool; `graphql_query` and `graphql_mutate` still reach it (ADR-0052).";
const WIPE = "Renamed `wipe_database`: it erases the data (ADR-0052).";
const EXPERIMENTS = "Per-feature experiments became one instance switch.";
const CERTIFICATES =
  "Deplo no longer asks for a certificate email, and the per-server certificate accounts went with it.";
const SECURITY = "Security updates are always on.";
const SHARED =
  "A shared variable belongs to one team and reaches an App only through its link (ADR-0051).";
const CLICKHOUSE = "ClickHouse is a template now, not a managed database.";
const DEPRECATED = "Long deprecated, removed before the API freezes at 1.0.";
const LINKED =
  "A server reaches Deplo over its own link, so it has no port to show and no update stop to wait on.";

const RANK =
  "A member has a role; the owner, member or viewer the old `role` held is their `rank` (`MemberRank`).";
const ACCESS =
  "Folder sharing and per-target access are called access, as in the app, not grants or nodes.";
const CLEANUP = "Named for what it does, not the tool underneath.";
const MIGRATION_ITEM =
  "A migration item can be an App or a database, so it is no longer called a service.";

const TYPED =
  "Typed instead of free-form JSON, so a wrong key or value is refused, not dropped.";

const CLOSED =
  "A closed set of values is an enum, so a typo is refused instead of stored as something else.";
const LABELS = "A list of labels, like the field that reads them back.";

const IDS = "Every id is an `ID`, so one variable type fits every id argument.";
const APP_ID =
  "A mutation that acts on an App takes `id`, like every other App mutation.";
const ONE_WAY =
  "One way to do it: GitHub installations list through `gitRepos`, a logo is found with `findAppLogo` and saved with `updateAppLogo`.";
const DATES =
  "Every date is an ISO 8601 string; the `DateTime` scalar no field used went with it.";

export const BREAKS: Record<string, string> = {
  "MCP tool cancel_all_deployments was removed.": MERGED,
  "MCP tool cancel_deployment was removed.": MERGED,
  "MCP tool move_database was removed.": MERGED,
  "MCP tool rename_app was removed.": MERGED,
  "MCP tool rename_database was removed.": MERGED,
  "MCP tool set_app_auto_deploy was removed.": MERGED,
  "MCP tool set_app_build_server was removed.": MERGED,
  "MCP tool set_app_compose_args was removed.": MERGED,
  "MCP tool set_app_console_enabled was removed.": MERGED,
  "MCP tool set_app_deploy_hook_enabled was removed.": MERGED,
  "MCP tool set_app_framework was removed.": MERGED,
  "MCP tool set_app_health_check was removed.": MERGED,
  "MCP tool set_app_replicas was removed.": MERGED,
  "MCP tool set_app_resources was removed.": MERGED,
  "MCP tool set_app_restart_when_unresponsive was removed.": MERGED,
  "MCP tool set_app_rollback_keep was removed.": MERGED,
  "MCP tool set_app_sticky_sessions was removed.": MERGED,
  "MCP tool set_database_image was removed.": MERGED,
  "MCP tool set_database_resources was removed.": MERGED,
  "MCP tool update_app_build was removed.": MERGED,
  "MCP tool add_certificate was removed.": NOT_AGENT,
  "MCP tool check_for_updates was removed.": NOT_AGENT,
  "MCP tool detect_app_logo was removed.": NOT_AGENT,
  "MCP tool list_certificates was removed.": NOT_AGENT,
  "MCP tool postpone_automatic_update was removed.": NOT_AGENT,
  "MCP tool read_changelog was removed.": NOT_AGENT,
  "MCP tool remove_certificate was removed.": NOT_AGENT,
  "MCP tool restart_panel was removed.": NOT_AGENT,
  "MCP tool retake_deployment_screenshot was removed.": NOT_AGENT,
  "MCP tool set_automatic_updates was removed.": NOT_AGENT,
  "MCP tool set_canary_releases was removed.": NOT_AGENT,
  "MCP tool set_certificate_email was removed.": NOT_AGENT,
  "MCP tool set_certificate_teams was removed.": NOT_AGENT,
  "MCP tool set_log_retention was removed.": NOT_AGENT,
  "MCP tool set_metrics_retention was removed.": NOT_AGENT,
  "MCP tool set_panel_https was removed.": NOT_AGENT,
  "MCP tool set_panel_url was removed.": NOT_AGENT,
  "MCP tool uninstall_server_agent was removed.": NOT_AGENT,
  "MCP tool rebuild_database was removed.": WIPE,
  "Experiment was removed.": EXPERIMENTS,
  "ExperimentKey was removed.": EXPERIMENTS,
  "ExperimentState was removed.": EXPERIMENTS,
  "Field Mutation.setExperiment was removed.": EXPERIMENTS,
  "Field Query.experiments was removed.": EXPERIMENTS,
  "Field Query.instanceExperiments was removed.": EXPERIMENTS,
  "MCP tool list_experiments was removed.": EXPERIMENTS,
  "MCP tool set_experiment was removed.": EXPERIMENTS,
  "CertificateAccount was removed.": CERTIFICATES,
  "Field Mutation.serverCertificateAccounts was removed.": CERTIFICATES,
  "Field Mutation.setCertificateEmail was removed.": CERTIFICATES,
  "Field Mutation.setSecurityUpdatesEnabled was removed.": SECURITY,
  "Field SecurityUpdatesStatus.enabled was removed.": SECURITY,
  "SharedVarTeam was removed.": SHARED,
  "Field AppSharedVar.autoInject was removed.": SHARED,
  "Field AppSharedVar.ownerTeamName was removed.": SHARED,
  "A required field SaveSharedVarInput.teamWide was added.": SHARED,
  "Field SaveSharedVarInput.teamIds was removed.": SHARED,
  "Field SharedVar.autoInject was removed.": SHARED,
  "Field SharedVar.editable was removed.": SHARED,
  "Field SharedVar.ownerTeam was removed.": SHARED,
  "Field SharedVar.teamIds was removed.": SHARED,
  "Field SharedVar.teams was removed.": SHARED,
  "MCP tool save_shared_var input teamIds was removed.": SHARED,
  'MCP tool create_database input type no longer accepts "clickhouse".':
    CLICKHOUSE,
  "UpdateStopServer was removed.": LINKED,
  "Field DeploMovePreviewServer.port was removed.": LINKED,
  "Field Mutation.leaveServerBehind was removed.": LINKED,
  "Field Server.agentPort was removed.": LINKED,
  "Field UpdateStop.leftBehind was removed.": LINKED,
  "Field UpdateStop.waitingOn was removed.": LINKED,
  "Enum value Capability.deploy was removed.": DEPRECATED,
  "Enum value Capability.manage_infra was removed.": DEPRECATED,
  "Enum value Capability.manage_s3 was removed.": DEPRECATED,
  "Field SecurityUpdate.actionable was removed.":
    "Use `counted`, which it always equaled.",
  "Enum value VolumeKind.service was removed.":
    "Use `app`, which it always meant.",
  "Field Mutation.rebuildDatabase was removed.":
    "Renamed `wipeDatabase`: it erases the data, unlike `rebuildApp`.",
  "AccessNodeGrant was removed.": ACCESS,
  "AccessNodeKind was removed.": ACCESS,
  "A required field RegistrationTeamAssignmentInput.rank was added.": RANK,
  "DockerCleanupRunStatus was removed.": CLEANUP,
  "DockerCleanupRun was removed.": CLEANUP,
  "DockerCleanupTrigger was removed.": CLEANUP,
  "Field AddMemberInput.role was removed.": RANK,
  "Field Member.role was removed.": RANK,
  "Field MigrationPlanEnvironment.services was removed.": MIGRATION_ITEM,
  "Field Mutation.moveMigrationServiceData was removed.": MIGRATION_ITEM,
  "Field Mutation.removeFolderGrant was removed.": ACCESS,
  "Field Mutation.runDockerCleanupNow was removed.": CLEANUP,
  "Field Mutation.setFolderGrant was removed.": ACCESS,
  "Field Query.folderGrants was removed.": ACCESS,
  "Field Query.grantableFolderCapabilities was removed.": ACCESS,
  "Field RegistrationTeamAssignmentInput.role was removed.": RANK,
  "Field SetMemberAccessInput.grants was removed.": ACCESS,
  "Field SetUserTeamAccessInput.grants was removed.": ACCESS,
  "Field TeamMembership.role was removed.": RANK,
  "Field TeamRole.builtinKey changed type from Role to DefaultRole.": RANK,
  "Field UpdateMemberInput.role was removed.": RANK,
  "Field UserDetailTeam.role was removed.": RANK,
  "Field UserTeamAccess.nodes was removed.": ACCESS,
  "Field UserTeamAccess.rank changed type from String to MemberRank.": RANK,
  "FolderGrant was removed.": ACCESS,
  "MCP tool list_folder_grants was removed.": ACCESS,
  "MCP tool run_docker_cleanup was removed.": CLEANUP,
  "MCP tool set_folder_grant was removed.": ACCESS,
  "MigrationPlanService was removed.": MIGRATION_ITEM,
  "NodeGrantInput was removed.": ACCESS,
  "Role was removed.": RANK,
  "Field BuildConfigInput.settings changed type from JSON to BuildMethodSettingsInput.":
    TYPED,
  "Argument Mutation.saveNotificationChannel(input:) has changed type from JSON! to NotificationChannelInput!.":
    TYPED,
  "Field Mutation.saveNotificationChannel changed type from JSON to NotificationChannel.":
    TYPED,
  "Field Query.apiContext changed type from JSON to ApiContext.": TYPED,
  "Field Query.notificationChannels changed type from JSON to [NotificationChannel!].":
    TYPED,
  "Argument Mutation.cancelAllDeployments(environment:) has changed type from String to DeploymentEnvironment.":
    CLOSED,
  "Argument Mutation.cancelAllDeployments(status:) has changed type from String to DeploymentStatus.":
    CLOSED,
  "Argument Mutation.createCronJob(targetKind:) has changed type from String! to WorkloadKind!.":
    CLOSED,
  "Argument Mutation.deleteAllDeployments(environment:) has changed type from String to DeploymentEnvironment.":
    CLOSED,
  "Argument Mutation.deleteAllDeployments(status:) has changed type from String to DeploymentStatus.":
    CLOSED,
  "Argument Mutation.moveOffServer(kind:) has changed type from String! to WorkloadKind!.":
    CLOSED,
  "Argument Mutation.setCronEnabled(targetKind:) has changed type from String! to WorkloadKind!.":
    CLOSED,
  "Argument Mutation.setServerRole(role:) has changed type from String! to ServerRole!.":
    CLOSED,
  "Argument Query.dataRecopySource(kind:) has changed type from String! to WorkloadKind!.":
    CLOSED,
  "Argument Query.detectRepoFramework(buildMethod:) has changed type from String! to BuildMethodChoice!.":
    CLOSED,
  "Field Activity.actorProvider changed type from String to GitProviderKind.":
    CLOSED,
  "Field AppEnvInput.type changed type from String to EnvVarType.": CLOSED,
  "Field AppPreviewSettingsInput.forkPolicy changed type from String to PreviewForkPolicy.":
    CLOSED,
  "Field AppPreviewSettingsInput.requiredLabels changed type from String to [String!].":
    LABELS,
  "Field AppPreview.status changed type from String to AppPreviewStatus.":
    CLOSED,
  "Field AppPreviewsView.forkPolicy changed type from String to PreviewForkPolicy.":
    CLOSED,
  "Field AppSharedVar.scope changed type from String to SharedVarScope.":
    CLOSED,
  "Field BuildConfigInput.buildMethod changed type from String to BuildMethodChoice.":
    CLOSED,
  "Field CloneDestination.provider changed type from String to GitProviderKind.":
    CLOSED,
  "Field ClonedRepository.provider changed type from String to GitProviderKind.":
    CLOSED,
  "Field ConnectGitProviderInput.provider changed type from String! to GitConnectionProvider!.":
    CLOSED,
  "Field CronJobInput.overlap changed type from String to CronOverlap.": CLOSED,
  "Field CronJobInput.shell changed type from String to CronShell.": CLOSED,
  "Field CronJob.lastStatus changed type from String to CronRunStatus.": CLOSED,
  "Field CronJob.overlap changed type from String to CronOverlap.": CLOSED,
  "Field CronJob.shell changed type from String to CronShell.": CLOSED,
  "Field CronJobsView.targetKind changed type from String to WorkloadKind.":
    CLOSED,
  "Field CronJob.targetKind changed type from String to WorkloadKind.": CLOSED,
  "Field CronRun.status changed type from String to CronRunStatus.": CLOSED,
  "Field CronRun.trigger changed type from String to CronTrigger.": CLOSED,
  "Field Deployment.creatorProvider changed type from String to GitProviderKind.":
    CLOSED,
  "Field DiskWorkload.kind changed type from String to WorkloadKind.": CLOSED,
  "Field Domain.source changed type from String to DomainSource.": CLOSED,
  "Field Environment.kind changed type from String to EnvironmentKind.": CLOSED,
  "Field GitConnection.provider changed type from String to GitConnectionProvider.":
    CLOSED,
  "Field GitRepoInput.provider changed type from String! to GitProviderKind!.":
    CLOSED,
  "Field GitRepoInput.triggerType changed type from String to GitTrigger.":
    CLOSED,
  "Field InstanceSettings.panelUrlSource changed type from String to PanelUrlSource.":
    CLOSED,
  "Field LogLine.level changed type from String to LogLevel.": CLOSED,
  "Field MigrationDataService.targetKind changed type from String to WorkloadKind.":
    CLOSED,
  "Field MigrationRunItem.targetKind changed type from String to WorkloadKind.":
    CLOSED,
  "Field MigrationRun.phase changed type from String to MigrationRunPhase.":
    CLOSED,
  "Field MigrationRun.status changed type from String to MigrationRunStatus.":
    CLOSED,
  "Field PanelTunnel.status changed type from String to PanelTunnelStatus.":
    CLOSED,
  "Field PreviewEnvVar.type changed type from String to EnvVarType.": CLOSED,
  "Field PublishedPortInput.protocol changed type from String to PortProtocol.":
    CLOSED,
  "Field PublishedPort.protocol changed type from String to PortProtocol.":
    CLOSED,
  "Field RestartedWorkload.kind changed type from String to WorkloadKind.":
    CLOSED,
  "Field SearchCron.targetKind changed type from String to WorkloadKind.":
    CLOSED,
  "Field SearchEnvironment.kind changed type from String to EnvironmentKind.":
    CLOSED,
  "Field SecuritySubject.kind changed type from String to WorkloadKind.":
    CLOSED,
  "Field Server.role changed type from String to ServerRole.": CLOSED,
  "Field ServerWorkload.kind changed type from String to WorkloadKind.": CLOSED,
  "Field Volume.type changed type from String to VolumeKind.": CLOSED,
  "MCP tool delete_deployments input status now accepts only listed values.":
    CLOSED,
  "MCP tool set_app_preview_settings input forkPolicy now accepts only listed values.":
    CLOSED,
  "MCP tool set_app_preview_settings input requiredLabels changed type.":
    LABELS,
  "MCP tool update_cron_job input overlap now accepts only listed values.":
    CLOSED,
  "MCP tool update_cron_job input shell now accepts only listed values.":
    CLOSED,
  "MCP tool update_server input role now accepts only listed values.": CLOSED,
  "A required argument Mutation.addEnv(id:) was added.": APP_ID,
  "A required argument Mutation.dismissImportedDomains(id:) was added.": APP_ID,
  "A required argument Mutation.dismissPendingChanges(id:) was added.": APP_ID,
  "A required argument Mutation.importEnv(id:) was added.": APP_ID,
  "A required argument Mutation.moveAppToEnvironment(id:) was added.": APP_ID,
  "A required argument Mutation.moveAppToFolder(id:) was added.": APP_ID,
  "A required argument Mutation.moveAppToProject(id:) was added.": APP_ID,
  "A required argument Mutation.redeploy(id:) was added.": APP_ID,
  "A required argument Mutation.renderComposeStack(id:) was added.": APP_ID,
  "A required argument Mutation.runAppBackup(id:) was added.": APP_ID,
  "A required argument Mutation.setAppEnv(id:) was added.": APP_ID,
  "A required argument Mutation.setAppPreviewSettings(id:) was added.": APP_ID,
  "A required argument Mutation.setConsoleEnabled(id:) was added.": APP_ID,
  "A required argument Mutation.transferAppToTeam(id:) was added.": APP_ID,
  "A required argument Mutation.writeAppFile(id:) was added.": APP_ID,
  "Argument Mutation.addBasicAuthUser(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.addDomain(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.addEnv(appId:) was removed.": APP_ID,
  "Argument Mutation.authorizeMcpClient(appIds:) has changed type from [String!] to [ID!].":
    IDS,
  "Argument Mutation.authorizeMcpClient(clientId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.authorizeMcpClient(expectedTeamId:) has changed type from String to ID.":
    IDS,
  "Argument Mutation.authorizeMcpClient(folderIds:) has changed type from [String!] to [ID!].":
    IDS,
  "Argument Mutation.authorizeMcpClient(projectIds:) has changed type from [String!] to [ID!].":
    IDS,
  "Argument Mutation.authorizeMcpClient(teamIds:) has changed type from [String!] to [ID!].":
    IDS,
  "Argument Mutation.cancelBackupRun(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.cancelDeploMove(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.cancelDeployment(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.checkServerHealth(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.checkServerHostInfo(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.checkServerReadiness(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.clearAppBuildCache(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.connectDatabase(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.connectDatabase(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.createDatabaseForApp(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteApp(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.deleteBackupArtifacts(targetId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteBackup(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteBackupRun(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteDatabase(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteDestination(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteEnv(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.deletePasskey(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteRegistry(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteRole(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteSharedVar(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deleteTeam(teamId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.deployWithoutMigratedData(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.destinationRecoveryKey(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.disconnectDatabase(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.disconnectDatabase(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.disconnectDatabaseFromAllApps(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.dismissEnvExampleKey(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.dismissImportedDomains(appId:) was removed.": APP_ID,
  "Argument Mutation.dismissMigrationReport(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.dismissPendingChanges(appId:) was removed.": APP_ID,
  "Argument Mutation.findAppLogo(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.finishDeploMoveWithoutSource(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.finishMigration(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.handOverMigrationSources(fromTeamId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.ignoreSecurityUpdate(vulnIds:) has changed type from [String!]! to [ID!]!.":
    IDS,
  "Argument Mutation.importEnv(appId:) was removed.": APP_ID,
  "Argument Mutation.importMigrationMembers(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.importMigrationProject(projectId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.importMigrationProject(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.importMigrationProject(serviceIds:) has changed type from [String!] to [ID!].":
    IDS,
  "Argument Mutation.makeEnvSecret(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.makeSharedVarSecret(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.moveAppToEnvironment(appId:) was removed.": APP_ID,
  "Argument Mutation.moveAppToFolder(appId:) was removed.": APP_ID,
  "Argument Mutation.moveAppToProject(appId:) was removed.": APP_ID,
  "Argument Mutation.moveAppToServer(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.moveAppToServer(serverId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.moveDatabaseToEnvironment(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.moveOffServer(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.moveOffServer(serverId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.moveOffServer(toServerId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.planMigrationDataMove(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.rebuildApp(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.redeploy(appId:) was removed.": APP_ID,
  "Argument Mutation.redeployDatabase(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.redeploy(deploymentId:) has changed type from String to ID.":
    IDS,
  "Argument Mutation.reissueServerBootstrap(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.reloadApp(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.removeBasicAuthUser(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeCertificate(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeDestinationOffServer(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeDestinationOffServer(serverId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeDnsProvider(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeDomain(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeGitConnection(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeGithubApp(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeMember(userId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.removeServer(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.renameApp(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.renameDatabase(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.renameEnv(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.renamePasskey(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.renameServer(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.renderComposeStack(appId:) was removed.": APP_ID,
  "Argument Mutation.reorderMyTeams(teamIds:) has changed type from [String!]! to [ID!]!.":
    IDS,
  "Argument Mutation.reorderServers(serverIds:) has changed type from [String!]! to [ID!]!.":
    IDS,
  "Argument Mutation.requestTakeover(runId:) has changed type from String to ID.":
    IDS,
  "Argument Mutation.resetRole(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.resetUserPasskeys(userId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.resetUserTwoFactor(userId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.restartDatabase(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.restartDeploPanel(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.restartServerTraefik(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.restartServerWorkloads(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.restoreBackup(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.retakeDeploymentScreenshot(deploymentId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.retryDeploMove(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.retryServerAgentUpdate(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.revealAppDeployHook(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.revealBasicAuthPassword(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.revealConnection(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.revealRegistrationLink(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.revertMigration(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.revokeRegistrationLink(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.revokeSession(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.revokeToken(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.rollbackDeployment(deploymentId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.rotateAppDeployHook(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.rotateDatabasePassword(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.rotateToken(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.runAppBackup(appId:) was removed.": APP_ID,
  "Argument Mutation.runAppBackup(destinationId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.runBackup(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.runDatabaseBackup(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.runDatabaseBackup(destinationId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.saveDnsProvider(teamIds:) has changed type from [String!]! to [ID!]!.":
    IDS,
  "Argument Mutation.setAppAutoDeploy(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppBuildServer(buildServerId:) has changed type from String to ID.":
    IDS,
  "Argument Mutation.setAppBuildServer(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppComposeUpArgs(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppDeployHookEnabled(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppEnv(appId:) was removed.": APP_ID,
  "Argument Mutation.setAppFramework(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppPorts(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppPreviewSettings(appId:) was removed.": APP_ID,
  "Argument Mutation.setAppReplicas(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppRestartLoopGuard(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppRestartWhenUnresponsive(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppRollbackKeep(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppScreenshots(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppStickySessions(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppTraefikLabels(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setAppVolumes(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setCertificateTeams(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setConsoleEnabled(appId:) was removed.": APP_ID,
  "Argument Mutation.setDatabaseMounts(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setDatabaseRestartLoopGuard(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setDatabaseRunning(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setEnvNote(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setMigrationMachineAddress(serverId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setMigrationMachineAddress(sourceId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setPrimaryDomain(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setServerAddressFamily(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setServerBuildFallback(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setServerDeployConcurrency(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setServerPreferredAddress(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setServerRole(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setServerTimezone(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setSharedVarAppLink(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setSharedVarAppLink(varId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.setSharedVarNote(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.skipDeploMoveWorkload(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.skipDeploMoveWorkload(workloadId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.startApp(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.startDeploMove(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.startWithoutMigratedData(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.stopApp(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.stopMigration(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.switchTeam(teamId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.testDestination(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.testGitConnection(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.toggleBackup(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.transferAppToTeam(appId:) was removed.": APP_ID,
  "Argument Mutation.transferAppToTeam(teamId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.transferDatabaseToTeam(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.transferDatabaseToTeam(teamId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.transferInstanceOwner(userId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.transferTeamOwnership(userId:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.unignoreSecurityUpdate(vulnIds:) has changed type from [String!]! to [ID!]!.":
    IDS,
  "Argument Mutation.uninstallServerAgent(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.unlinkEnv(id:) has changed type from String! to ID!.": IDS,
  "Argument Mutation.updateAppBuild(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateAppHealthCheck(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateAppLogo(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateAppResources(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateAppSource(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateBackup(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateBasicAuthUserPassword(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateDatabase(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateDatabaseImage(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateDatabaseLogo(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateDatabaseResources(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateDnsProvider(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateDnsProvider(teamIds:) has changed type from [String!]! to [ID!]!.":
    IDS,
  "Argument Mutation.updateDomain(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.updateGitConnection(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.verifyDomain(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Mutation.writeAppFile(appId:) was removed.": APP_ID,
  "Argument Query.appDatabaseOptions(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.appMetrics(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.appMetricsHistory(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.appMetricsMarkers(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.appNewDatabase(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.appRuntime(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.appStorageFile(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.appTransferInfo(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.backupArtifactCount(targetId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.backupRuns(appId:) has changed type from String to ID.": IDS,
  "Argument Query.backupRuns(databaseId:) has changed type from String to ID.":
    IDS,
  "Argument Query.basicAuthUsers(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.consoleInfo(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.databaseAppLinks(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.databaseConsoleInfo(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.database(id:) has changed type from String! to ID!.": IDS,
  "Argument Query.databaseLogsInfo(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.databaseMetrics(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.databaseMetricsHistory(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.databaseMetricsMarkers(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.databaseRuntime(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.databaseShellLabel(databaseId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.databaseTransferInfo(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.dataRecopySource(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.deleteUserImpact(userId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.deploMoveStatus(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.deployment(id:) has changed type from String! to ID!.": IDS,
  "Argument Query.deployments(appId:) has changed type from String to ID.": IDS,
  "Argument Query.destinationRemovalImpact(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.destinationTestReport(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.detectRepoFramework(installationId:) has changed type from String to ID.":
    IDS,
  "Argument Query.domains(appId:) has changed type from String to ID.": IDS,
  "Argument Query.env(appId:) has changed type from String! to ID!.": IDS,
  "Argument Query.gitBranches(connectionId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.githubSignInUrl(installationId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.gitRepos(connectionId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.logsInfo(appId:) has changed type from String! to ID!.": IDS,
  "Argument Query.mcpConnected(tokenId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.migrationRun(id:) has changed type from String! to ID!.": IDS,
  "Argument Query.migrationSession(runId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.serverDiskUsage(serverId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.server(id:) has changed type from String! to ID!.": IDS,
  "Argument Query.serverMetricsHistory(serverId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.serverMetrics(serverId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.serverRemovalBlockers(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.serverWorkloads(id:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.sharedVarsForApp(appId:) has changed type from String! to ID!.":
    IDS,
  "Argument Query.userDetail(userId:) has changed type from String! to ID!.":
    IDS,
  "Argument Subscription.databasesStatus(ids:) has changed type from [String!]! to [ID!]!.":
    IDS,
  "Argument Subscription.databaseStatus(id:) has changed type from String! to ID!.":
    IDS,
  "DateTime was removed.": DATES,
  "Field AddMemberInput.roleId changed type from String to ID.": IDS,
  "Field AddMemberInput.userId changed type from String! to ID!.": IDS,
  "Field AddServerInput.teamIds changed type from [String!] to [ID!].": IDS,
  "Field ApiToken.appIds changed type from [String!] to [ID!].": IDS,
  "Field ApiToken.folderIds changed type from [String!] to [ID!].": IDS,
  "Field ApiToken.projectIds changed type from [String!] to [ID!].": IDS,
  "Field ApiToken.teamIds changed type from [String!] to [ID!].": IDS,
  "Field AppPreviewSettingsInput.serverId changed type from String to ID.": IDS,
  "Field AppPreviewsView.serverId changed type from String to ID.": IDS,
  "Field CertificateAccessInput.teamIds changed type from [String!]! to [ID!]!.":
    IDS,
  "Field Certificate.id changed type from String to ID.": IDS,
  "Field Certificate.teamIds changed type from [String!] to [ID!].": IDS,
  "Field CertificateUse.appId changed type from String to ID.": IDS,
  "Field CloneDestination.connectionId changed type from String to ID.": IDS,
  "Field CloneDestination.installationId changed type from String to ID.": IDS,
  "Field CloneDestination.ownerId changed type from String to ID.": IDS,
  "Field ClonedRepository.connectionId changed type from String to ID.": IDS,
  "Field ClonedRepository.installationId changed type from String to ID.": IDS,
  "Field CloneRepositoryInput.connectionId changed type from String to ID.":
    IDS,
  "Field CloneRepositoryInput.installationId changed type from String to ID.":
    IDS,
  "Field ComposeNameClashesInput.environmentId changed type from String to ID.":
    IDS,
  "Field ComposeNameClashesInput.folderId changed type from String to ID.": IDS,
  "Field ComposeNameClashesInput.projectId changed type from String to ID.":
    IDS,
  "Field ComposeNameClashesInput.serverId changed type from String to ID.": IDS,
  "Field CreateAppFromTemplateInput.environmentId changed type from String to ID.":
    IDS,
  "Field CreateAppFromTemplateInput.folderId changed type from String to ID.":
    IDS,
  "Field CreateAppFromTemplateInput.projectId changed type from String to ID.":
    IDS,
  "Field CreateAppFromTemplateInput.serverId changed type from String to ID.":
    IDS,
  "Field CreateAppInput.buildServerId changed type from String to ID.": IDS,
  "Field CreateAppInput.environmentId changed type from String to ID.": IDS,
  "Field CreateAppInput.folderId changed type from String to ID.": IDS,
  "Field CreateAppInput.projectId changed type from String to ID.": IDS,
  "Field CreateAppInput.serverId changed type from String to ID.": IDS,
  "Field CreateAppInput.sharedVarIds changed type from [String!] to [ID!].":
    IDS,
  "Field CreateBackupInput.appId changed type from String to ID.": IDS,
  "Field CreateBackupInput.databaseId changed type from String to ID.": IDS,
  "Field CreateBackupInput.destinationId changed type from String! to ID!.":
    IDS,
  "Field CreateDestinationInput.serverId changed type from String to ID.": IDS,
  "Field CreateTokenInput.appIds changed type from [String!] to [ID!].": IDS,
  "Field CreateTokenInput.folderIds changed type from [String!] to [ID!].": IDS,
  "Field CreateTokenInput.projectIds changed type from [String!] to [ID!].":
    IDS,
  "Field CreateTokenInput.teamIds changed type from [String!] to [ID!].": IDS,
  "Field DeleteUserInput.userId changed type from String! to ID!.": IDS,
  "Field DeploMoveDatabaseHost.id changed type from String to ID.": IDS,
  "Field DeploMovePreview.id changed type from String to ID.": IDS,
  "Field DeploMovePreviewServer.id changed type from String to ID.": IDS,
  "Field DeploMoveServer.id changed type from String to ID.": IDS,
  "Field DeploMoveServer.targetId changed type from String to ID.": IDS,
  "Field DeploMoveStatus.id changed type from String to ID.": IDS,
  "Field DeploMoveTargetServer.id changed type from String to ID.": IDS,
  "Field DeploMoveWorkload.id changed type from String to ID.": IDS,
  "Field ExecConsoleInput.appId changed type from String! to ID!.": IDS,
  "Field ExecDatabaseConsoleInput.databaseId changed type from String! to ID!.":
    IDS,
  "Field GitProvider.id changed type from String to ID.": IDS,
  "Field GitRepoInput.connectionId changed type from String to ID.": IDS,
  "Field GitRepoInput.installationId changed type from String to ID.": IDS,
  "Field InstanceSettings.deploHostId changed type from String to ID.": IDS,
  "Field MigrationDataService.sourceId changed type from String to ID.": IDS,
  "Field MigrationDataService.sourceServerId changed type from String to ID.":
    IDS,
  "Field MigrationDataService.targetId changed type from String to ID.": IDS,
  "Field MigrationDataService.targetServerId changed type from String to ID.":
    IDS,
  "Field MigrationPlacementInput.buildServerId changed type from String to ID.":
    IDS,
  "Field MigrationPlacementInput.serverId changed type from String! to ID!.":
    IDS,
  "Field MigrationPlacementInput.serviceId changed type from String! to ID!.":
    IDS,
  "Field MigrationPlanEnvironment.sourceId changed type from String to ID.":
    IDS,
  "Field MigrationPlanProject.sourceId changed type from String to ID.": IDS,
  "Field MigrationPlanServer.deploServerId changed type from String to ID.":
    IDS,
  "Field MigrationPlanServer.sourceId changed type from String to ID.": IDS,
  "Field MigrationQueuedTeamInput.teamId changed type from String to ID.": IDS,
  "Field MigrationRecopySource.runId changed type from String to ID.": IDS,
  "Field MigrationRecopySource.sourceId changed type from String to ID.": IDS,
  "Field MigrationRun.id changed type from String to ID.": IDS,
  "Field MigrationRunItem.targetId changed type from String to ID.": IDS,
  "Field MigrationRun.sessionId changed type from String to ID.": IDS,
  "Field MigrationRunTargetInput.buildServerId changed type from String to ID.":
    IDS,
  "Field MigrationRunTargetInput.projectId changed type from String! to ID!.":
    IDS,
  "Field MigrationRunTargetInput.serverId changed type from String to ID.": IDS,
  "Field MigrationRunTargetInput.serviceId changed type from String! to ID!.":
    IDS,
  "Field MigrationRun.teamId changed type from String to ID.": IDS,
  "Field MigrationSourceTeam.teamId changed type from String to ID.": IDS,
  "Field Passkey.id changed type from String to ID.": IDS,
  "Field PublishedPortInput.id changed type from String to ID.": IDS,
  "Field RecognizedFramework.id changed type from String to ID.": IDS,
  "Field RegistrationTeamAssignmentInput.teamId changed type from String! to ID!.":
    IDS,
  "Field RoleScope.appIds changed type from [String!] to [ID!].": IDS,
  "Field RoleScope.environmentIds changed type from [String!] to [ID!].": IDS,
  "Field RoleScope.folderIds changed type from [String!] to [ID!].": IDS,
  "Field RoleScopeInput.appIds changed type from [String!] to [ID!].": IDS,
  "Field RoleScopeInput.environmentIds changed type from [String!] to [ID!].":
    IDS,
  "Field RoleScopeInput.folderIds changed type from [String!] to [ID!].": IDS,
  "Field RoleScopeInput.projectIds changed type from [String!] to [ID!].": IDS,
  "Field RoleScope.projectIds changed type from [String!] to [ID!].": IDS,
  "Field SaveSharedVarInput.appIds changed type from [String!] to [ID!].": IDS,
  "Field SaveSharedVarInput.id changed type from String to ID.": IDS,
  "Field SecurityUpdate.vulnId changed type from String to ID.": IDS,
  "Field ServerDiskUsage.measuredAt changed type from Float to String.": DATES,
  "Field ServerReadinessCheck.id changed type from String to ID.": IDS,
  "Field ServerReadinessReport.serverId changed type from String to ID.": IDS,
  "Field SetMemberAccessInput.roleId changed type from String! to ID!.": IDS,
  "Field SetMemberAccessInput.userId changed type from String! to ID!.": IDS,
  "Field SetServerTeamsInput.serverId changed type from String! to ID!.": IDS,
  "Field SetServerTeamsInput.teamIds changed type from [String!] to [ID!].":
    IDS,
  "Field SetUserTeamAccessInput.roleId changed type from String! to ID!.": IDS,
  "Field SetUserTeamAccessInput.teamId changed type from String! to ID!.": IDS,
  "Field SetUserTeamAccessInput.userId changed type from String! to ID!.": IDS,
  "Field ShellLabelInput.appId changed type from String! to ID!.": IDS,
  "Field SourceMove.id changed type from String to ID.": IDS,
  "Field Takeover.runId changed type from String to ID.": IDS,
  "Field UpdateBackupInput.destinationId changed type from String! to ID!.":
    IDS,
  "Field UpdateMemberInput.roleId changed type from String to ID.": IDS,
  "Field UpdateMemberInput.userId changed type from String! to ID!.": IDS,
  "Field UpdateRoleInput.id changed type from String! to ID!.": IDS,
  "Field UpdateSourceInput.serverId changed type from String to ID.": IDS,
  "Field UpdateTokenInput.appIds changed type from [String!] to [ID!].": IDS,
  "Field UpdateTokenInput.folderIds changed type from [String!] to [ID!].": IDS,
  "Field UpdateTokenInput.id changed type from String! to ID!.": IDS,
  "Field UpdateTokenInput.projectIds changed type from [String!] to [ID!].":
    IDS,
  "Field UpdateTokenInput.teamIds changed type from [String!] to [ID!].": IDS,
  "Field UpdateUserAdminInput.userId changed type from String! to ID!.": IDS,
  "Field UpsertEnvInput.appId changed type from String! to ID!.": IDS,
  "Field UsageReportPreview.instanceId changed type from String to ID.": IDS,
  "Field UserTeamInput.roleId changed type from String to ID.": IDS,
  "Field UserTeamInput.teamId changed type from String! to ID!.": IDS,
  "Field UserTeamInput.userId changed type from String! to ID!.": IDS,
  "Field VolumeInput.id changed type from String to ID.": IDS,
  "GithubRepo was removed.": ONE_WAY,
  "Field Mutation.detectAppLogo was removed.": ONE_WAY,
  "Field Query.githubBranches was removed.": ONE_WAY,
  "Field Query.githubInstallations was removed.": ONE_WAY,
  "Field Query.githubRepos was removed.": ONE_WAY,
  "MCP tool list_repos input connectionId became required.": ONE_WAY,
  "MCP tool list_repos input installationId was removed.": ONE_WAY,
};
