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
  Puzzle,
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

export const NoCertificatesArt = art("noCertificates", [
  panel(X(0), bare(icon(FileBadge, 0.8)), { ghost: true, w: 1.1, h: 1.3 }),
  globe(X(2.5)),
]);

export const LicensesFailedArt = art("licensesFailed", [
  sign(X(0), Scale, { s: 1 }),
  badge(X(1, 1, 0.3), TriangleAlert),
]);

export const NoReleasesArt = art("noReleases", [
  link([X(-0.6), X(4)], { solid: true }),
  ...[0.4, 1.9, 3.4].map((s) => disc(X(s), 0.3, Milestone, { ghost: true })),
]);

export const ReleasesUnreadableArt = art("releasesUnreadable", [
  globe(X(0)),
  link([X(1), X(2.2)]),
  sign(X(2.3), History),
  badge(X(3.2, 1, 0.3), TriangleAlert),
]);

export const NoGitHostArt = art("noGitHost", [
  crate(X(0), { icon: GitBranch }),
  link([X(1.2), X(2.4)]),
  globe(X(3.3), 0.5),
]);

export const NoPackagesArt = art("noPackages", [
  crate(X(0), { ghost: true, icon: Package }),
  crate(X(2), { ghost: true, size: [0.8, 0.7, 0.5] }),
]);

export const NoMatchingPackagesArt = art("noMatchingPackages", [
  crate(X(0), { icon: Package }),
  sign(X(1.7), Scale, { s: 0.7 }),
  badge(X(2.6, 0.8, 0.4), SearchX),
]);

export const NobodyToBringArt = art("nobodyToBring", [
  person(X(0)),
  link([X(0.6), X(1.8)], { arrow: true }),
  person(X(2.4), { ghost: true }),
]);

export const NoPeopleMatchArt = art("noPeopleMatch", [
  person(X(0)),
  person(X(1.1), { ghost: true }),
  badge(X(1.9, 1, 0.3), SearchX),
]);

export const NoServerToDeployArt = art("noServerToDeploy", [
  crate(X(0)),
  link([X(1.2), X(2.2)], { arrow: true }),
  server(X(3.3), { ghost: true }),
]);

export const NothingToBringArt = art("nothingToBring", [
  server(X(0)),
  link([X(1.4), X(2.4)], { arrow: true }),
  crate(X(3.4), { ghost: true, size: [1.1, 0.9, 0.4] }),
]);

export const NoChannelsArt = art("noChannels", [
  phone(X(0), icon(Bell)),
  link([X(0.9), X(2)]),
  sign(X(2.1), Mail, { ghost: true }),
]);

export const NoRegistryArt = art("noRegistry", [
  crate(X(0)),
  front(crate(X(0, 0.62), { icon: Box })),
  crate(X(2.1), { ghost: true }),
]);

export const PickRoleArt = art("pickRole", [
  sign(X(0), ShieldCheck),
  sheet(X(1.4), rows(3), { w: 1.3, d: 1 }),
  badge(X(2.6, 0.5, 0.6), MousePointerClick),
]);

export const NoDevicesArt = art("noDevices", [
  phone(X(0), rows(3)),
  panel(X(1.4), win(rows(2, true)), { ghost: true, w: 1.6, h: 1.1 }),
]);

export const NoPasskeysArt = art("noPasskeys", [
  sign(X(0), Fingerprint, { s: 1 }),
  sheet(X(1.5), icon(Key, 0.8), { ghost: true, w: 1, d: 0.8 }),
]);

export const NoUpdatesArt = art("noUpdates", [
  server(X(0)),
  badge(X(1.1, 1.3, 0.5), History),
]);

export const NoExtensionsArt = art("noExtensions", [
  panel(X(0), win(rows(2, true)), { w: 1.6, h: 1.1 }),
  crate(X(2.6), { ghost: true, icon: Puzzle }),
]);

export const ExtensionsFailedArt = art("extensionsFailed", [
  sign(X(0), Puzzle, { s: 1 }),
  badge(X(1, 1, 0.3), TriangleAlert),
]);
