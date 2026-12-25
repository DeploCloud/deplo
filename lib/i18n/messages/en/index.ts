import activity from "./activity.json";
import client from "./client";
import clientErrors from "./client-errors.json";
import errors from "./errors.json";
import errorsAccess from "./errors/access.json";
import errorsAccountLinks from "./errors/account-links.json";
import errorsAccount from "./errors/account.json";
import errorsApi from "./errors/api.json";
import errorsApps from "./errors/apps.json";
import errorsAuth from "./errors/auth.json";
import errorsBackups from "./errors/backups.json";
import errorsCrons from "./errors/crons.json";
import errorsDatabases from "./errors/databases.json";
import errorsDeploy from "./errors/deploy.json";
import errorsDeployments from "./errors/deployments.json";
import errorsDomains from "./errors/domains.json";
import errorsEnv from "./errors/env.json";
import errorsFolders from "./errors/folders.json";
import errorsInstance from "./errors/instance.json";
import errorsIntegrations from "./errors/integrations.json";
import errorsMembers from "./errors/members.json";
import errorsMigrations from "./errors/migrations.json";
import errorsMove from "./errors/move.json";
import errorsProjects from "./errors/projects.json";
import errorsRegistries from "./errors/registries.json";
import errorsRoutes from "./errors/routes.json";
import errorsServers from "./errors/servers.json";
import errorsTakeover from "./errors/takeover.json";
import errorsTeams from "./errors/teams.json";
import errorsTokens from "./errors/tokens.json";
import globalError from "./global-error.json";
import notify from "./notify.json";

const messages = {
  ...client,
  activity,
  clientErrors,
  errors: {
    ...errors,
    access: errorsAccess,
    account: errorsAccount,
    accountLinks: errorsAccountLinks,
    api: errorsApi,
    apps: errorsApps,
    auth: errorsAuth,
    backups: errorsBackups,
    crons: errorsCrons,
    databases: errorsDatabases,
    deploy: errorsDeploy,
    deployments: errorsDeployments,
    domains: errorsDomains,
    env: errorsEnv,
    folders: errorsFolders,
    instance: errorsInstance,
    integrations: errorsIntegrations,
    members: errorsMembers,
    migrations: errorsMigrations,
    move: errorsMove,
    projects: errorsProjects,
    registries: errorsRegistries,
    routes: errorsRoutes,
    servers: errorsServers,
    takeover: errorsTakeover,
    teams: errorsTeams,
    tokens: errorsTokens,
  },
  globalError,
  notify,
};

export default messages;
