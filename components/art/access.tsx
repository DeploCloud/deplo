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

export const AppBackupsLockedArt = art(
  "An app and its backup crate behind a padlock",
  [app(X(0)), crate(X(2.4), { icon: Archive }), lock(1.5, 1)],
);

export const AppPreviewsLockedArt = art(
  "An app and the preview a pull request makes, behind a padlock",
  [app(X(0)), app(X(2.4), { ghost: true, body: rows(2, true) }), lock(1.5, 1)],
);

export const AppCronLockedArt = art("An app and its clock behind a padlock", [
  app(X(0)),
  disc(X(2.5), 0.5, Clock),
  lock(1.6, 1),
]);

export const DeploymentLogsLockedArt = art(
  "A deployment's build log behind a padlock",
  [
    sign(X(0), Rocket),
    panel(X(1.3), win(rows(3)), { w: 1.5, h: 1.1 }),
    lock(2.4, 0.7),
  ],
);

export const AppEnvLockedArt = art(
  "A sheet of secret values behind a padlock",
  [panel(X(0), bare(pairs(3, true)), { w: 1.5, h: 1.1 }), lock(1.1, 0.75)],
);

export const AppLogsLockedArt = art("A running log behind a padlock", [
  panel(X(0), win(term(2)), { w: 1.6, h: 1.15 }),
  lock(1.3, 0.8),
]);

export const AppMonitoringLockedArt = art(
  "An app's live chart behind a padlock",
  [
    panel(X(0), win(chart([0.2, 0.6, 0.35, 0.8, 0.5])), { w: 1.7, h: 1.15 }),
    lock(1.4, 0.8),
  ],
);

export const TeamMonitoringLockedArt = art(
  "A server and its chart behind a padlock",
  [
    server(X(0)),
    panel(X(1.6), bare(chart([0.3, 0.7, 0.4, 0.9])), { w: 1.2, h: 0.9 }),
    lock(1.2, 1),
  ],
);

export const GeneralSettingsLockedArt = art(
  "The team's settings behind a padlock",
  [sign(X(0), Settings, { s: 1.1 }), lock(0.8, 0.7)],
);

export const MemberNothingToDoArt = art(
  "A person, a blank list and a small padlock",
  [
    person(X(0)),
    sheet(X(0.9), rows(2, true), { ghost: true, w: 1, d: 0.7 }),
    lock(0.5, 0.6, 0.6),
  ],
);

export const DbBackupsLockedArt = art(
  "A database and its backup crate behind a padlock",
  [db(X(0)), crate(X(1.8)), lock(1, 0.8)],
);

export const DbConsoleLockedArt = art("A database console behind a padlock", [
  db(X(0)),
  panel(X(1.2), bare(term(1)), { w: 1.3, h: 0.95 }),
  lock(0.8, 0.9),
]);

export const DbCronLockedArt = art("A database's clock behind a padlock", [
  db(X(0)),
  disc(X(2), 0.45, Clock),
  lock(1, 0.8),
]);

export const StorageLockedArt = art("Two databases behind a padlock", [
  db(X(0)),
  db(X(1.7), { h: 0.8, bands: 1 }),
  lock(0.9, 0.8),
]);

export const VariablesLockedArt = art(
  "Shared code between braces behind a padlock",
  [panel(X(0), bare(code(2)), { w: 1.4, h: 1.05 }), lock(1, 0.75)],
);

export const TokensLockedArt = art("A key card behind a padlock", [
  sheet(X(0), icon(Key, 0.8), { w: 1.2, d: 0.9 }),
  lock(0.9, 0.7),
]);

export const NotificationsLockedArt = art("A phone ringing behind a padlock", [
  phone(X(0), icon(Bell)),
  lock(0.6, 0.6),
]);

export const AgentsLockedArt = art(
  "An AI agent and the server it reaches, behind a padlock",
  [sign(X(0), Bot), server(X(2), { units: 2 }), lock(1.7, 0.9)],
);

export const GitLockedArt = art("A repository crate behind a padlock", [
  crate(X(0), { icon: GitBranch }),
  lock(0.8, 0.8),
]);

export const MembersLockedArt = art("Two people behind a padlock", [
  person(X(0)),
  person(X(1)),
  lock(1.2, 0.6),
]);

export const RolesLockedArt = art(
  "A shield and its list of rights behind a padlock",
  [
    sign(X(0), ShieldCheck),
    sheet(X(1.3), rows(3), { w: 1.1, d: 0.8 }),
    lock(1.2, 0.8),
  ],
);

export const CantCreateAppsArt = art("An app outline behind a padlock", [
  app(X(0), { ghost: true }),
  lock(0.9, 1),
]);
