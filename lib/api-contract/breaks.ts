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
};
