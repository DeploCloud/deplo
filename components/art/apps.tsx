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
  db,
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

export const NoAppsMatchArt = art(
  "Two app outlines and a search that found neither",
  [
    app(X(0), { ghost: true }),
    app(X(2.6), { ghost: true }),
    badge(X(4, 0.8, 0.6), SearchX),
  ],
);

export const NoSecurityUpdatesArt = art(
  "An app with a shield that needs nothing",
  [app(X(0)), badge(X(1.3, 0.8, 0.7), ShieldCheck)],
);

export const FolderEmptyArt = art(
  "An open folder tray with nothing in it but an outline",
  [
    block(X(0), [1.9, 1.4, 0.32]),
    block(X(0, 0.32), [0.7, 0.3, 0.12]),
    sheet(X(0.9, 0.32, 0.55), rows(2, true), { ghost: true, w: 0.9, d: 0.6 }),
  ],
);

export const EnvNoAppsArt = art(
  "An Environment plate with an outline where an app goes",
  [
    floor([-0.7, -1.5, 0], 3.4, 2.3),
    sign(X(-0.6), Layers),
    app(X(2.1), { ghost: true }),
  ],
);

export const ProjectEmptyArt = art(
  "Three empty Environment plates stacked in a Project",
  [
    ...[0, 0.35, 0.7].map((z) =>
      block(X(0, z), [1.8, 1.8, 0], {}, { ghost: true }),
    ),
  ],
);

export const FirstAppArt = art("A plate with two app outlines and a plus", [
  floor([-0.6, -1.9, 0], 3.2, 3.4),
  app(X(0), { ghost: true }),
  app(X(2.5), { ghost: true }),
  badge(X(3.9, 0.9, 0.7), Plus),
]);

export const AppNoDeploymentsArt = art(
  "A commit with an arrow to an app not deployed yet",
  [
    sign(X(0), GitCommitHorizontal),
    link([X(1.1), X(2.1)], { arrow: true }),
    app(X(3.2), { ghost: true }),
  ],
);

export const TeamNoDeploymentsArt = art(
  "A rocket at the start of a track with no launches on it",
  [
    sign(X(0), Rocket),
    link([X(1.1), X(4.8)], { solid: true }),
    ...[2, 3, 4].map((s) => disc(X(s), 0.2, undefined, { ghost: true })),
  ],
);

export const RecentNoDeploymentsArt = art(
  "A list of deployments with blank rows and a rocket",
  [
    panel(X(0), win(rows(3, true)), { w: 1.8, h: 1.2 }),
    badge(X(1.8, 1, 0.3), Rocket),
  ],
);

export const AppNoDomainsArt = art(
  "The web on one side, an app on the other, nothing joining them",
  [globe(X(0)), link([X(1), X(2)]), app(X(3.2))],
);

export const PrNoGithubAppArt = art(
  "A repository and an app with the cable between them pulled out",
  [
    crate(X(0), { icon: GitBranch }),
    link([X(1.2), X(2.4)]),
    app(X(3.6)),
    badge(X(1.8, 0.25), Unplug),
  ],
);

export const NoPreviewsArt = art(
  "An app and the outline of the preview a pull request makes",
  [
    app(X(0)),
    link([X(1.4), X(2.3)], { arrow: true }),
    app(X(3.4), { ghost: true, body: rows(2, true) }),
    badge(X(4.4, 0.9, 0.6), GitPullRequest),
  ],
);

export const PreviewsNeedRepoArt = art(
  "A repository outline that would feed an app its previews",
  [
    crate(X(0), { ghost: true, icon: GitBranch }),
    link([X(1.2), X(2.2)], { arrow: true }),
    app(X(3.3)),
  ],
);

export const PreviewsOffArt = art("An app with its preview switched off", [
  app(X(0)),
  app(X(2.6), { ghost: true }),
  badge(X(4, 0.8, 0.6), PowerOff),
]);

export const NoBasicAuthArt = art(
  "An app with an open padlock: anyone can come in",
  [app(X(0)), front(padlock(X(1.3, 0, 0.5), 0.8, { open: true }))],
);

export const NoMatchingCredentialsArt = art(
  "Two key cards and a search that found neither",
  [
    sheet(X(0), icon(Key, 0.8), { w: 1, d: 0.8 }),
    sheet(X(1.6), icon(Key, 0.8), { w: 1, d: 0.8 }),
    badge(X(2.9, 0.5, 0.4), SearchX),
  ],
);

export const ConsoleConnectingArt = art("A console reaching out to a server", [
  panel(X(0), win(term(1)), { w: 1.5, h: 1.1 }),
  link([X(1.7), X(2.9)], { pulse: true }),
  server(X(4)),
]);

export const ConsoleNotRunningArt = art(
  "An empty console and an app that is switched off",
  [
    panel(X(0), bare(term(0)), { w: 1.4, h: 1 }),
    app(X(2.6), { ghost: true }),
    badge(X(3.9, 0.9, 0.6), PowerOff),
  ],
);

export const LiveNoLogsArt = art(
  "An app and a log window with nothing written yet",
  [
    app(X(0)),
    link([X(1.3), X(2.2)], { arrow: true }),
    panel(X(2.3), win(rows(3, true)), { w: 1.6, h: 1.15 }),
  ],
);

export const NewAppNoServerArt = art(
  "An app outline with an arrow to a server that is not there",
  [
    app(X(0), { ghost: true }),
    link([X(1.3), X(2.3)], { arrow: true }),
    server(X(3.4), { ghost: true }),
  ],
);

export const NoNewReposArt = art("A row of empty repository crates", [
  crate(X(0), { ghost: true, icon: GitBranch }),
  crate(X(2), { ghost: true }),
  crate(X(4), { ghost: true }),
]);

export const NewTemplateGoneArt = art(
  "A template card that could not be fetched",
  [
    panel(X(0), win(bars([0.5, 0.8, 0.4], true)), {
      ghost: true,
      w: 1.6,
      h: 1.1,
    }),
    badge(X(1.6, 0.9, 0.3), CloudOff),
  ],
);

export const NewRepoGoneArt = art(
  "A repository crate that is no longer there",
  [
    crate(X(0), { ghost: true, icon: GitBranch, size: [1.2, 0.9, 0.75] }),
    badge(X(1.2, 0.8, 0.6), CircleX),
  ],
);

export const NewComposeGoneArt = art(
  "A compose file outline that could not be read",
  [
    panel(X(0), bare(code(3)), { ghost: true, w: 1.3, h: 1.4 }),
    badge(X(1.3, 1.1, 0.3), FileX),
  ],
);

export const MetricsNotRunningArt = art(
  "A flat chart beside an app that is switched off",
  [
    panel(X(0), win(chart([0.1, 0.1, 0.1, 0.1])), { w: 1.8, h: 1.2 }),
    badge(X(1.8, 1, 0.3), PowerOff),
  ],
);

export const LogSourcesEmptyArt = art(
  "Three blank log sheets waiting for something to read",
  [
    ...[0, 1.4, 2.8].map((s) =>
      panel(X(s), bare(rows(3, true)), { ghost: true, w: 1, h: 1.2 }),
    ),
  ],
);

export const LogSourcesArt = art(
  "An app and a database both writing into one log window",
  [
    app(X(0)),
    link([X(1.3), X(2.2)], { arrow: true }),
    panel(X(2.3), win(rows(4)), { w: 1.7, h: 1.25 }),
    link([X(5.1), X(4.15)], { arrow: true }),
    db(X(5.9)),
  ],
);
