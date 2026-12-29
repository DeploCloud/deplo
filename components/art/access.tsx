import {
  Archive,
  Bell,
  Bot,
  Clock,
  Container,
  GitBranch,
  Key,
  Rocket,
  Settings,
  ShieldCheck,
} from "lucide-react";

import {
  app,
  art,
  bare,
  bars,
  chart,
  code,
  crate,
  db,
  disc,
  icon,
  padlock,
  pairs,
  panel,
  person,
  phone,
  rows,
  server,
  sheet,
  sign,
  term,
  win,
  X,
} from "./kit";

export const AppBackupsLockedArt = art("appBackupsLocked", [
  app(X(0)),
  crate(X(2.3), { icon: Archive }),
  padlock(X(1.25, -0.2)),
]);

export const AppPreviewsLockedArt = art("appPreviewsLocked", [
  app(X(0)),
  app(X(2.5), { ghost: true, body: rows(2, true) }),
  padlock(X(1.25, -0.2)),
]);

export const AppCronLockedArt = art("appCronLocked", [
  app(X(0)),
  disc(X(2.2), 34, Clock),
  padlock(X(1.2, -0.2)),
]);

export const DeploymentLogsLockedArt = art("deploymentLogsLocked", [
  sign(X(0), Rocket),
  panel(X(1.55), win(rows(3)), { w: 1.8, h: 1.35 }),
  padlock(X(4, -0.2)),
]);

export const ResourcesLockedArt = art("resourcesLocked", [
  panel(X(0), bare(bars([0.4, 0.8, 0.55, 0.7])), { w: 1.9, h: 1.3 }),
  padlock(X(2.5, -0.2)),
]);

export const AppEnvLockedArt = art("appEnvLocked", [
  panel(X(0), bare(pairs(3, true)), { w: 2, h: 1.3 }),
  padlock(X(2.6, -0.2)),
]);

export const AppLogsLockedArt = art("appLogsLocked", [
  panel(X(0), win(term(2)), { w: 2.1, h: 1.4 }),
  padlock(X(2.7, -0.2)),
]);

export const AppMonitoringLockedArt = art("appMonitoringLocked", [
  panel(X(0), win(chart([0.2, 0.6, 0.35, 0.8, 0.5])), { w: 2.1, h: 1.4 }),
  padlock(X(2.7, -0.2)),
]);

export const TeamMonitoringLockedArt = art("teamMonitoringLocked", [
  server(X(0)),
  panel(X(1.25), bare(chart([0.3, 0.7, 0.4, 0.9])), { w: 1.6, h: 1.1 }),
  padlock(X(1.05, -0.2)),
]);

export const GeneralSettingsLockedArt = art("generalSettingsLocked", [
  sign(X(0), Settings, { s: 1.4 }),
  padlock(X(1.75, -0.2)),
]);

export const MemberNothingToDoArt = art("memberNothingToDo", [
  person(X(0)),
  sheet(X(1.7), rows(3, true), { ghost: true }),
  padlock(X(0.75, -0.2), 0.8),
]);

export const DbBackupsLockedArt = art("dbBackupsLocked", [
  db(X(0)),
  crate(X(2)),
  padlock(X(0.95, -0.2)),
]);

export const DbConsoleLockedArt = art("dbConsoleLocked", [
  db(X(0)),
  panel(X(1.05), bare(term(1)), { w: 1.6, h: 1.1 }),
  padlock(X(0.88, -0.2)),
]);

export const DbLogsLockedArt = art("dbLogsLocked", [
  db(X(0)),
  panel(X(1.05), win(rows(3)), { w: 1.7, h: 1.3 }),
  padlock(X(0.88, -0.2)),
]);

export const DbCronLockedArt = art("dbCronLocked", [
  db(X(0)),
  disc(X(1.85), 34, Clock),
  padlock(X(0.92, -0.2)),
]);

export const StorageLockedArt = art("storageLocked", [
  db(X(0)),
  db(X(1.75), { h: 62, bands: 1 }),
  padlock(X(0.88, -0.2)),
]);

export const VariablesLockedArt = art("variablesLocked", [
  panel(X(0), bare(code(3)), { w: 1.8, h: 1.35 }),
  padlock(X(2.3, -0.2)),
]);

export const TokensLockedArt = art("tokensLocked", [
  sheet(X(0), icon(Key, 0.8), { w: 1.3, h: 1.3 }),
  padlock(X(0.85, -0.2)),
]);

export const NotificationsLockedArt = art("notificationsLocked", [
  phone(X(0), icon(Bell, 0.8)),
  padlock(X(1.2, -0.2)),
]);

export const AgentsLockedArt = art("agentsLocked", [
  sign(X(0), Bot),
  server(X(2.5), { units: 2 }),
  padlock(X(1.5, -0.2)),
]);

export const GitLockedArt = art("gitLocked", [
  crate(X(0), { icon: GitBranch }),
  padlock(X(0.85, -0.2)),
]);

export const RegistriesLockedArt = art("registriesLocked", [
  crate(X(0), { icon: Container }),
  crate(X(1.75), { icon: Container }),
  padlock(X(2.6, -0.2)),
]);

export const MembersLockedArt = art("membersLocked", [
  person(X(0)),
  person(X(1.45)),
  padlock(X(2.15, -0.2), 0.9),
]);

export const RolesLockedArt = art("rolesLocked", [
  sign(X(0), ShieldCheck),
  sheet(X(2.25), rows(3)),
  padlock(X(1.45, -0.2)),
]);

export const CantCreateAppsArt = art("cantCreateApps", [
  app(X(0), { ghost: true }),
  padlock(X(1.05, -0.2)),
]);
