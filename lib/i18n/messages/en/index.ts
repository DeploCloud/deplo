import account from "./account.json";
import activity from "./activity.json";
import app from "./app.json";
import appSettings from "./app-settings.json";
import art from "./art.json";
import auth from "./auth.json";
import backups from "./backups.json";
import clientErrors from "./client-errors.json";
import common from "./common.json";
import crons from "./crons.json";
import databases from "./databases.json";
import deployments from "./deployments.json";
import domains from "./domains.json";
import env from "./env.json";
import errors from "./errors.json";
import errorsAccess from "./errors/access.json";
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
import integrations from "./integrations.json";
import mcp from "./mcp.json";
import members from "./members.json";
import migrations from "./migrations.json";
import monitoring from "./monitoring.json";
import move from "./move.json";
import newApp from "./new-app.json";
import notify from "./notify.json";
import oauth from "./oauth.json";
import overview from "./overview.json";
import permissions from "./permissions.json";
import platform from "./platform.json";
import security from "./security.json";
import securityUpdates from "./security-updates.json";
import servers from "./servers.json";
import settings from "./settings.json";
import shared from "./shared.json";
import shell from "./shell.json";
import takeover from "./takeover.json";
import templates from "./templates.json";
import teams from "./teams.json";
import tokens from "./tokens.json";

const messages = {
  account,
  activity,
  app,
  appSettings,
  art,
  auth,
  backups,
  clientErrors,
  common,
  crons,
  databases,
  deployments,
  domains,
  env,
  errors: {
    ...errors,
    access: errorsAccess,
    account: errorsAccount,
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
  integrations,
  mcp,
  members,
  migrations,
  monitoring,
  move,
  newApp,
  notify,
  oauth,
  overview,
  permissions,
  platform,
  security,
  securityUpdates,
  servers,
  settings,
  shared,
  shell,
  takeover,
  templates,
  teams,
  tokens,
};

export default messages;
