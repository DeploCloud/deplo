import {
  CircleX,
  CloudOff,
  FileX,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Key,
  Layers,
  Plus,
  PowerOff,
  Rocket,
  Search,
  SearchX,
  ShieldCheck,
  Unplug,
} from "lucide-react";

import {
  app,
  art,
  badge,
  bare,
  bars,
  block,
  chart,
  code,
  crate,
  disc,
  floor,
  front,
  globe,
  icon,
  link,
  padlock,
  panel,
  rows,
  server,
  sheet,
  sign,
  term,
  win,
  X,
} from "./kit";

export const NoAppsMatchArt = art("noAppsMatch", [
  app(X(0), { ghost: true }),
  app(X(2.6), { ghost: true }),
  badge(X(4, 0.8, 0.6), SearchX),
]);

export const NoSecurityUpdatesArt = art("noSecurityUpdates", [
  app(X(0)),
  badge(X(1.3, 0.8, 0.7), ShieldCheck),
]);

export const FolderEmptyArt = art("folderEmpty", [
  block(X(0), [1.9, 1.4, 0.32]),
  block(X(0, 0.32), [0.7, 0.3, 0.12]),
  sheet(X(0.9, 0.32, 0.55), rows(2, true), { ghost: true, w: 0.9, d: 0.6 }),
]);

export const EnvNoAppsArt = art("envNoApps", [
  floor([-0.7, -1.5, 0], 3.4, 2.3),
  sign(X(-0.6), Layers),
  app(X(2.1), { ghost: true }),
]);

export const ProjectEmptyArt = art("projectEmpty", [
  ...[0, 0.35, 0.7].map((z) =>
    block(X(0, z), [1.8, 1.8, 0], {}, { ghost: true }),
  ),
]);

export const FirstAppArt = art("firstApp", [
  floor([-0.6, -1.9, 0], 3.2, 3.4),
  app(X(0), { ghost: true }),
  app(X(2.5), { ghost: true }),
  badge(X(3.9, 0.9, 0.7), Plus),
]);

export const AppNoDeploymentsArt = art("appNoDeployments", [
  sign(X(0), GitCommitHorizontal),
  link([X(1.1), X(2.1)], { arrow: true }),
  app(X(3.2), { ghost: true }),
]);

export const TeamNoDeploymentsArt = art("teamNoDeployments", [
  sign(X(0), Rocket),
  link([X(1.1), X(4.8)], { solid: true }),
  ...[2, 3, 4].map((s) => disc(X(s), 0.2, undefined, { ghost: true })),
]);

export const RecentNoDeploymentsArt = art("recentNoDeployments", [
  panel(X(0), win(rows(3, true)), { w: 1.8, h: 1.2 }),
  badge(X(1.8, 1, 0.3), Rocket),
]);

export const AppNoDomainsArt = art("appNoDomains", [
  globe(X(0)),
  link([X(1), X(2)]),
  app(X(3.2)),
]);

export const PrNoGithubAppArt = art("prNoGithubApp", [
  crate(X(0), { icon: GitBranch }),
  link([X(1.2), X(2.4)]),
  app(X(3.6)),
  badge(X(1.8, 0.25), Unplug),
]);

export const NoPreviewsArt = art("noPreviews", [
  app(X(0)),
  link([X(1.4), X(2.3)], { arrow: true }),
  app(X(3.4), { ghost: true, body: rows(2, true) }),
  badge(X(4.4, 0.9, 0.6), GitPullRequest),
]);

export const PreviewsNeedRepoArt = art("previewsNeedRepo", [
  crate(X(0), { ghost: true, icon: GitBranch }),
  link([X(1.2), X(2.2)], { arrow: true }),
  app(X(3.3)),
]);

export const PreviewsOffArt = art("previewsOff", [
  app(X(0)),
  app(X(2.6), { ghost: true }),
  badge(X(4, 0.8, 0.6), PowerOff),
]);

export const NoBasicAuthArt = art("noBasicAuth", [
  app(X(0)),
  front(padlock(X(1.3, 0, 0.5), 0.8, { open: true })),
]);

export const NoMatchingCredentialsArt = art("noMatchingCredentials", [
  sheet(X(0), icon(Key, 0.8), { w: 1, d: 0.8 }),
  sheet(X(1.6), icon(Key, 0.8), { w: 1, d: 0.8 }),
  badge(X(2.9, 0.5, 0.4), SearchX),
]);

export const ConsoleConnectingArt = art("consoleConnecting", [
  panel(X(0), win(term(1)), { w: 1.5, h: 1.1 }),
  link([X(1.7), X(2.9)], { pulse: true }),
  server(X(4)),
]);

export const ConsoleNotRunningArt = art("consoleNotRunning", [
  panel(X(0), bare(term(0)), { w: 1.4, h: 1 }),
  app(X(2.6), { ghost: true }),
  badge(X(3.9, 0.9, 0.6), PowerOff),
]);

export const LiveNoLogsArt = art("liveNoLogs", [
  app(X(0)),
  link([X(1.3), X(2.2)], { arrow: true }),
  panel(X(2.3), win(rows(3, true)), { w: 1.6, h: 1.15 }),
]);

export const NewAppNoServerArt = art("newAppNoServer", [
  app(X(0), { ghost: true }),
  link([X(1.3), X(2.3)], { arrow: true }),
  server(X(3.4), { ghost: true }),
]);

export const NoNewReposArt = art("noNewRepos", [
  crate(X(0), { ghost: true, icon: GitBranch }),
  crate(X(2), { ghost: true }),
  crate(X(4), { ghost: true }),
]);

export const NewTemplateGoneArt = art("newTemplateGone", [
  panel(X(0), win(bars([0.5, 0.8, 0.4], true)), {
    ghost: true,
    w: 1.6,
    h: 1.1,
  }),
  badge(X(1.6, 0.9, 0.3), CloudOff),
]);

export const NewRepoGoneArt = art("newRepoGone", [
  crate(X(0), { ghost: true, icon: GitBranch, size: [1.2, 0.9, 0.75] }),
  badge(X(1.2, 0.8, 0.6), CircleX),
]);

export const NewComposeGoneArt = art("newComposeGone", [
  panel(X(0), bare(code(3)), { ghost: true, w: 1.3, h: 1.4 }),
  badge(X(1.3, 1.1, 0.3), FileX),
]);

export const MetricsNotRunningArt = art("metricsNotRunning", [
  panel(X(0), win(chart([0.1, 0.1, 0.1, 0.1])), { w: 1.8, h: 1.2 }),
  badge(X(1.8, 1, 0.3), PowerOff),
]);

export const LogSourcesEmptyArt = art("logSourcesEmpty", [
  ...[0, 1.4, 2.8].map((s) =>
    panel(X(s), bare(rows(3, true)), { ghost: true, w: 1, h: 1.2 }),
  ),
]);

export const RepoSearchArt = art("repoSearch", [
  crate(X(0), { icon: GitBranch }),
  badge(X(1.2, 0.8, 0.5), Search),
]);
