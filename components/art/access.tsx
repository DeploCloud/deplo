import {
  Archive,
  Bell,
  Bot,
  Clock,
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
  front,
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

const lock = (s: number, f: number, size = 0.8) =>
  front(padlock(X(s, 0, f), size));

export const AppBackupsLockedArt = art("appBackupsLocked", [
  app(X(0)),
  crate(X(2.4), { icon: Archive }),
  lock(1.5, 1),
]);

export const AppPreviewsLockedArt = art("appPreviewsLocked", [
  app(X(0)),
  app(X(2.4), { ghost: true, body: rows(2, true) }),
  lock(1.5, 1),
]);

export const AppCronLockedArt = art("appCronLocked", [
  app(X(0)),
  disc(X(2.5), 0.5, Clock),
  lock(1.6, 1),
]);

export const DeploymentLogsLockedArt = art("deploymentLogsLocked", [
  sign(X(0), Rocket),
  panel(X(1.3), win(rows(3)), { w: 1.5, h: 1.1 }),
  lock(2.4, 0.7),
]);

export const ResourcesLockedArt = art("resourcesLocked", [
  panel(X(0), bare(bars([0.4, 0.7, 0.5])), { w: 1.4, h: 1 }),
  lock(1.2, 0.7),
]);

export const AppEnvLockedArt = art("appEnvLocked", [
  panel(X(0), bare(pairs(3, true)), { w: 1.5, h: 1.1 }),
  lock(1.1, 0.75),
]);

export const AppLogsLockedArt = art("appLogsLocked", [
  panel(X(0), win(term(2)), { w: 1.6, h: 1.15 }),
  lock(1.3, 0.8),
]);

export const AppMonitoringLockedArt = art("appMonitoringLocked", [
  panel(X(0), win(chart([0.2, 0.6, 0.35, 0.8, 0.5])), { w: 1.7, h: 1.15 }),
  lock(1.4, 0.8),
]);

export const TeamMonitoringLockedArt = art("teamMonitoringLocked", [
  server(X(0)),
  panel(X(1.6), bare(chart([0.3, 0.7, 0.4, 0.9])), { w: 1.2, h: 0.9 }),
  lock(1.2, 1),
]);

export const GeneralSettingsLockedArt = art("generalSettingsLocked", [
  sign(X(0), Settings, { s: 1.1 }),
  lock(0.8, 0.7),
]);

export const MemberNothingToDoArt = art("memberNothingToDo", [
  person(X(0)),
  sheet(X(0.9), rows(2, true), { ghost: true, w: 1, d: 0.7 }),
  lock(0.5, 0.6, 0.6),
]);

export const DbBackupsLockedArt = art("dbBackupsLocked", [
  db(X(0)),
  crate(X(1.8)),
  lock(1, 0.8),
]);

export const DbConsoleLockedArt = art("dbConsoleLocked", [
  db(X(0)),
  panel(X(1.2), bare(term(1)), { w: 1.3, h: 0.95 }),
  lock(0.8, 0.9),
]);

export const DbLogsLockedArt = art("dbLogsLocked", [
  db(X(0)),
  panel(X(1.2), win(term(2)), { w: 1.3, h: 0.95 }),
  lock(0.8, 0.9),
]);

export const DbCronLockedArt = art("dbCronLocked", [
  db(X(0)),
  disc(X(2), 0.45, Clock),
  lock(1, 0.8),
]);

export const StorageLockedArt = art("storageLocked", [
  db(X(0)),
  db(X(1.7), { h: 0.8, bands: 1 }),
  lock(0.9, 0.8),
]);

export const VariablesLockedArt = art("variablesLocked", [
  panel(X(0), bare(code(2)), { w: 1.4, h: 1.05 }),
  lock(1, 0.75),
]);

export const TokensLockedArt = art("tokensLocked", [
  sheet(X(0), icon(Key, 0.8), { w: 1.2, d: 0.9 }),
  lock(0.9, 0.7),
]);

export const NotificationsLockedArt = art("notificationsLocked", [
  phone(X(0), icon(Bell)),
  lock(0.6, 0.6),
]);

export const AgentsLockedArt = art("agentsLocked", [
  sign(X(0), Bot),
  server(X(2), { units: 2 }),
  lock(1.7, 0.9),
]);

export const GitLockedArt = art("gitLocked", [
  crate(X(0), { icon: GitBranch }),
  lock(0.8, 0.8),
]);

export const MembersLockedArt = art("membersLocked", [
  person(X(0)),
  person(X(1)),
  lock(1.2, 0.6),
]);

export const RolesLockedArt = art("rolesLocked", [
  sign(X(0), ShieldCheck),
  sheet(X(1.3), rows(3), { w: 1.1, d: 0.8 }),
  lock(1.2, 0.8),
]);

export const CantCreateAppsArt = art("cantCreateApps", [
  app(X(0), { ghost: true }),
  lock(0.9, 1),
]);
