import {
  CircleX,
  CloudOff,
  FileX,
  GitBranch,
  GitCommitHorizontal,
  Globe,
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
  back,
  box,
  chart,
  code,
  crate,
  disc,
  front,
  icon,
  link,
  padlock,
  panel,
  piece,
  rows,
  server,
  sheet,
  sign,
  term,
  win,
  X,
  zone,
} from "./kit";

export const NoAppsMatchArt = art("noAppsMatch", [
  app(X(0), { ghost: true }),
  app(X(2.4), { ghost: true }),
  badge(X(3.4, 1.5), SearchX),
]);

export const NoSecurityUpdatesArt = art("noSecurityUpdates", [
  app(X(0)),
  badge(X(1.04, 1.5), ShieldCheck),
]);

export const FolderEmptyArt = art("folderEmpty", [
  back(
    piece(
      X(0),
      116,
      82,
      <path d="M0 74V8Q0 0 8 0H38L50 12H104Q112 12 112 20V30" />,
    ),
  ),
  sheet(X(0, 0.55), rows(3, true), { ghost: true, w: 1.1, h: 1.05 }),
  front(box(X(0), 116, 52, undefined, { q: 9 })),
]);

export const EnvNoAppsArt = art("envNoApps", [
  zone(X(1.1, -0.3), 236, 106),
  sign(X(-0.95), Layers),
  app(X(2.15), { ghost: true }),
]);

export const ProjectEmptyArt = art("projectEmpty", [
  back(box(X(0, 0.7), 84, 60, undefined, { ghost: true })),
  box(X(0, 0.35), 104, 60, undefined, { ghost: true }),
  front(box(X(0), 124, 60, bare(rows(1, true)), { ghost: true })),
]);

export const FirstAppArt = art("firstApp", [
  zone(X(1.2, -0.3), 252, 106),
  app(X(0), { ghost: true }),
  app(X(2.4)),
  badge(X(3.4, 1.5), Plus),
]);

export const AppNoDeploymentsArt = art("appNoDeployments", [
  sign(X(0), GitCommitHorizontal),
  link([X(1.45), X(2.4)], { arrow: true }),
  app(X(3.65), { ghost: true }),
]);

export const TeamNoDeploymentsArt = art("teamNoDeployments", [
  sign(X(0), Rocket),
  link([X(1.35), X(5)], { solid: true }),
  ...[2.1, 3.2, 4.3].map((s) => disc(X(s), 10, undefined, { ghost: true })),
]);

export const RecentNoDeploymentsArt = art("recentNoDeployments", [
  panel(X(0), win(rows(3, true)), { w: 2.2, h: 1.45 }),
  badge(X(2.85, 1.85), Rocket),
]);

export const AppNoDomainsArt = art("appNoDomains", [
  back(
    box(
      X(0),
      180,
      114,
      win(() => (
        <>
          <rect
            x={14}
            y={26}
            width={152}
            height={20}
            rx={10}
            strokeDasharray="3 4"
          />
          <Globe x={23} y={30} width={12} height={12} strokeWidth={3} />
          <path d="M43 31v10" />
          <rect x={14} y={58} width={44} height={42} rx={5} />
          <path d="M70 66h80M70 79h62M70 92h72" />
        </>
      )),
    ),
  ),
]);

export const PrNoGithubAppArt = art("prNoGithubApp", [
  crate(X(0), { icon: GitBranch }),
  link([X(0.8), X(3)]),
  app(X(4.05)),
  badge(X(1.9, 0.71), Unplug),
]);

export const NoPreviewsArt = art("noPreviews", [
  piece(
    X(0),
    60,
    118,
    <>
      <path d="M9 18V100M9 78C9 56 47 66 47 46" />
      <circle cx={9} cy={9} r={9} />
      <circle cx={9} cy={109} r={9} />
      <circle cx={47} cy={37} r={9} />
    </>,
  ),
  piece(X(0.98, 1.68), 22, 1, <path d="M0 0H22" />, undefined, {
    ghost: true,
  }),
  app(X(2.4, 0.92), { ghost: true, body: rows(2, true) }),
  box(X(2.4), 100, 30, () => <path d="M14 15h50" />),
  piece(X(0.55, 0.18), 58, 1, <path d="M0 0H58" />, undefined, {
    ghost: true,
  }),
]);

export const PreviewsNeedRepoArt = art("previewsNeedRepo", [
  crate(X(0), { ghost: true, icon: GitBranch }),
  link([X(0.95), X(2)], { arrow: true }),
  app(X(3.25)),
]);

export const PreviewsOffArt = art("previewsOff", [
  app(X(0)),
  app(X(2.4), { ghost: true }),
  badge(X(3.4, 1.5), PowerOff),
]);

export const NoBasicAuthArt = art("noBasicAuth", [
  app(X(0)),
  padlock(X(1.05, -0.2), 1, { open: true }),
]);

export const NoMatchingCredentialsArt = art("noMatchingCredentials", [
  sheet(X(0), icon(Key, 0.8)),
  sheet(X(1.8), icon(Key, 0.8)),
  badge(X(2.5, 0.3), SearchX),
]);

export const ConsoleConnectingArt = art("consoleConnecting", [
  panel(X(0), win(term(1)), { w: 1.8, h: 1.2 }),
  link([X(2.55), X(3.55)], { pulse: true }),
  server(X(4.55)),
]);

export const ConsoleNotRunningArt = art("consoleNotRunning", [
  panel(X(0), bare(term(0)), { w: 1.6, h: 1.15 }),
  app(X(3.4), { ghost: true }),
  badge(X(4.4, 1.5), PowerOff),
]);

export const LiveNoLogsArt = art("liveNoLogs", [
  app(X(0)),
  link([X(1.2), X(2.05)], { arrow: true }),
  panel(X(2.25), win(rows(3, true)), { w: 1.9, h: 1.35 }),
]);

export const NewAppNoServerArt = art("newAppNoServer", [
  app(X(0), { ghost: true }),
  link([X(1.2), X(2.2)], { arrow: true }),
  server(X(3.2), { ghost: true }),
]);

export const NoNewReposArt = art("noNewRepos", [
  crate(X(0), { ghost: true, icon: GitBranch }),
  crate(X(1.85), { ghost: true }),
  crate(X(3.7), { ghost: true }),
]);

export const NewTemplateGoneArt = art("newTemplateGone", [
  panel(X(0), win(bars([0.5, 0.8, 0.4], true)), {
    ghost: true,
    w: 2,
    h: 1.35,
  }),
  badge(X(2.6, 1.7), CloudOff),
]);

export const NewRepoGoneArt = art("newRepoGone", [
  crate(X(0), { ghost: true, icon: GitBranch, w: 96, h: 82 }),
  badge(X(1, 1.65), CircleX),
]);

export const NewComposeGoneArt = art("newComposeGone", [
  panel(X(0), bare(code(3)), { ghost: true, w: 1.5, h: 1.6 }),
  badge(X(1.95, 2), FileX),
]);

export const MetricsNotRunningArt = art("metricsNotRunning", [
  panel(X(0), win(chart([0.1, 0.1, 0.1, 0.1])), { w: 2.1, h: 1.4 }),
  badge(X(2.75, 1.78), PowerOff),
]);

export const LogSourcesEmptyArt = art("logSourcesEmpty", [
  ...[0, 1.7, 3.4].map((s) =>
    panel(X(s), bare(rows(3, true)), { ghost: true, w: 1.1, h: 1.4 }),
  ),
]);

export const RepoSearchArt = art("repoSearch", [
  crate(X(0), { icon: GitBranch }),
  badge(X(0.8, 1.3), Search),
]);
