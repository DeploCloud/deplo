import {
  Bell,
  Box,
  FileBadge,
  Fingerprint,
  GitBranch,
  History,
  Key,
  Mail,
  MousePointerClick,
  Package,
  Scale,
  SearchX,
  ShieldCheck,
  Milestone,
  TriangleAlert,
} from "lucide-react";

import {
  art,
  badge,
  bare,
  crate,
  disc,
  front,
  globe,
  icon,
  link,
  panel,
  person,
  phone,
  rows,
  server,
  sheet,
  sign,
  win,
  X,
} from "./kit";

export const NoCertificatesArt = art(
  "A certificate outline beside the web it would vouch for",
  [
    panel(X(0), bare(icon(FileBadge, 0.8)), { ghost: true, w: 1.1, h: 1.3 }),
    globe(X(2.5)),
  ],
);

export const LicensesFailedArt = art(
  "The scales of a license list that did not load",
  [sign(X(0), Scale, { s: 1 }), badge(X(1, 1, 0.3), TriangleAlert)],
);

export const NoReleasesArt = art("A release line with no versions on it yet", [
  link([X(-0.6), X(4)], { solid: true }),
  ...[0.4, 1.9, 3.4].map((s) => disc(X(s), 0.3, Milestone, { ghost: true })),
]);

export const ReleasesUnreadableArt = art(
  "The web and a warning: the release history did not load",
  [
    globe(X(0)),
    link([X(1), X(2.2)]),
    sign(X(2.3), History),
    badge(X(3.2, 1, 0.3), TriangleAlert),
  ],
);

export const NoGitHostArt = art(
  "A repository and the git host it is not connected to",
  [
    crate(X(0), { icon: GitBranch }),
    link([X(1.2), X(2.4)]),
    globe(X(3.3), 0.5),
  ],
);

export const NoPackagesArt = art("Two empty package crates", [
  crate(X(0), { ghost: true, icon: Package }),
  crate(X(2), { ghost: true, size: [0.8, 0.7, 0.5] }),
]);

export const NoMatchingPackagesArt = art(
  "A package and its license, and a search that found neither",
  [
    crate(X(0), { icon: Package }),
    sign(X(1.7), Scale, { s: 0.7 }),
    badge(X(2.6, 0.8, 0.4), SearchX),
  ],
);

export const NobodyToBringArt = art("A person with an arrow to nobody", [
  person(X(0)),
  link([X(0.6), X(1.8)], { arrow: true }),
  person(X(2.4), { ghost: true }),
]);

export const NoPeopleMatchArt = art(
  "A person, an outline, and a search that found nobody",
  [
    person(X(0)),
    person(X(1.1), { ghost: true }),
    badge(X(1.9, 1, 0.3), SearchX),
  ],
);

export const NoServerToDeployArt = art(
  "A crate of work with an arrow to a server that is not there",
  [
    crate(X(0)),
    link([X(1.2), X(2.2)], { arrow: true }),
    server(X(3.3), { ghost: true }),
  ],
);

export const NothingToBringArt = art(
  "A server with an arrow to an empty tray",
  [
    server(X(0)),
    link([X(1.4), X(2.4)], { arrow: true }),
    crate(X(3.4), { ghost: true, size: [1.1, 0.9, 0.4] }),
  ],
);

export const NoChannelsArt = art("A phone waiting for a channel to ring it", [
  phone(X(0), icon(Bell)),
  link([X(0.9), X(2)]),
  sign(X(2.1), Mail, { ghost: true }),
]);

export const NoRegistryArt = art(
  "A stack of image crates and room for a registry",
  [
    crate(X(0)),
    front(crate(X(0, 0.62), { icon: Box })),
    crate(X(2.1), { ghost: true }),
  ],
);

export const PickRoleArt = art(
  "A shield beside its list of rights, waiting for a pick",
  [
    sign(X(0), ShieldCheck),
    sheet(X(1.4), rows(3), { w: 1.3, d: 1 }),
    badge(X(2.6, 0.5, 0.6), MousePointerClick),
  ],
);

export const NoDevicesArt = art("A phone and the outline of another screen", [
  phone(X(0), rows(3)),
  panel(X(1.4), win(rows(2, true)), { ghost: true, w: 1.6, h: 1.1 }),
]);

export const NoPasskeysArt = art("A fingerprint beside an empty key card", [
  sign(X(0), Fingerprint, { s: 1 }),
  sheet(X(1.5), icon(Key, 0.8), { ghost: true, w: 1, d: 0.8 }),
]);

export const NoUpdatesArt = art("A server with a clock: no update has run", [
  server(X(0)),
  badge(X(1.1, 1.3, 0.5), History),
]);
