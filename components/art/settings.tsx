import {
  Fingerprint,
  GitBranch,
  History,
  Key,
  MousePointerClick,
  Package,
  Puzzle,
  Scale,
  SearchX,
  ShieldCheck,
  Milestone,
  Plus,
  TriangleAlert,
} from "lucide-react";

import {
  art,
  badge,
  box,
  crate,
  disc,
  front,
  globe,
  icon,
  link,
  panel,
  person,
  phone,
  piece,
  back,
  rows,
  server,
  sheet,
  sign,
  win,
  X,
} from "./kit";

export const NoCertificatesArt = art("noCertificates", [
  back(
    box(
      X(0),
      136,
      98,
      win(() => (
        <>
          <rect x={12} y={26} width={112} height={18} rx={9} />
          <path d="M23 35v-2a3 3 0 0 1 6 0v2M36 35h52M14 60h64M14 72h46" />
          <rect x={21} y={34} width={10} height={6} rx={1.5} />
        </>
      )),
    ),
  ),
  box(X(1.45, -0.35), 78, 78, () => <path d="M12 16h54M12 28h38M12 40h20" />),
  front(
    piece(
      X(1.95, -0.6),
      28,
      46,
      <>
        <path d="M9 25L4 46L14 40L24 46L19 25" />
        <circle cx={14} cy={14} r={14} />
        <circle cx={14} cy={14} r={6} />
      </>,
      <>
        <path d="M9 25L4 46L14 40L24 46L19 25Z" />
        <circle cx={14} cy={14} r={14} />
      </>,
    ),
  ),
]);

export const LicensesFailedArt = art("licensesFailed", [
  sign(X(0), Scale, { s: 1.4 }),
  badge(X(1.75, 1.7), TriangleAlert),
]);

export const NoReleasesArt = art("noReleases", [
  link([X(-0.6), X(4.4)], { solid: true }),
  ...[0.4, 1.9, 3.4].map((s) => disc(X(s), 20, Milestone, { ghost: true })),
]);

export const ReleasesUnreadableArt = art("releasesUnreadable", [
  globe(X(0)),
  link([X(0.9), X(2)]),
  sign(X(2.15), History),
  badge(X(3.4, 1.3), TriangleAlert),
]);

export const NoGitHostArt = art("noGitHost", [
  crate(X(0), { icon: GitBranch }),
  link([X(0.95), X(2.15)]),
  globe(X(3.05)),
]);

export const NoPackagesArt = art("noPackages", [
  crate(X(0), { ghost: true, icon: Package }),
  crate(X(1.75), { ghost: true, w: 62, h: 50 }),
]);

export const NoMatchingPackagesArt = art("noMatchingPackages", [
  crate(X(0), { icon: Package }),
  sign(X(1.05), Scale, { s: 0.8 }),
  badge(X(2.1, 1.1), SearchX),
]);

export const NobodyToBringArt = art("nobodyToBring", [
  person(X(0)),
  link([X(0.8), X(1.9)], { arrow: true }),
  person(X(2.75), { ghost: true }),
]);

export const NoPeopleMatchArt = art("noPeopleMatch", [
  person(X(0)),
  person(X(1.5), { ghost: true }),
  badge(X(2.05, 1.1), SearchX),
]);

export const NoServerToDeployArt = art("noServerToDeploy", [
  crate(X(0)),
  link([X(0.95), X(2)], { arrow: true }),
  server(X(3), { ghost: true }),
]);

export const NothingToBringArt = art("nothingToBring", [
  server(X(0)),
  link([X(1), X(2.05)], { arrow: true }),
  crate(X(3.15), { ghost: true, w: 88, h: 48 }),
]);

export const NoChannelsArt = art("noChannels", [
  back(box(X(0), 78, 138, () => <path d="M31 9h16M28 130h22" />, { q: 12 })),
  ...[0, 1, 2].map((i) =>
    front(
      box(
        X(0, 1.88 - i * 0.67),
        144,
        26,
        () => (
          <>
            <rect x={7} y={7} width={12} height={12} rx={3} />
            <path d="M28 9.5h52M28 16.5h80" />
          </>
        ),
        { q: 7, ghost: i === 2 },
      ),
    ),
  ),
]);

export const NoRegistryArt = art("noRegistry", [
  box(X(0), 136, 116, (w, h) => <path d={`M0 ${h / 2}H${w}`} />),
  ...[0, 1, 2, 3, 4, 5].map((i) =>
    box(
      X(((i % 3) - 1) * 0.8, i < 3 ? 1.21 : 0),
      30,
      30,
      i < 5 ? () => <path d="M11 0v9h8v-9" /> : Plus,
      { q: 4, ghost: i === 5 },
    ),
  ),
]);

export const PickRoleArt = art("pickRole", [
  sign(X(0), ShieldCheck),
  sheet(X(2.25), rows(3)),
  badge(X(3.05, 0.35), MousePointerClick),
]);

export const NoDevicesArt = art("noDevices", [
  phone(X(0), rows(3)),
  panel(X(1.45), win(rows(2, true)), { ghost: true, w: 1.9, h: 1.3 }),
]);

export const NoPasskeysArt = art("noPasskeys", [
  sign(X(0), Fingerprint, { s: 1.35 }),
  sheet(X(2.6), icon(Key, 0.8), { ghost: true, w: 1.1, h: 1.1 }),
]);

export const NoUpdatesArt = art("noUpdates", [
  server(X(0)),
  badge(X(0.85, 1.6), History),
]);

export const NoExtensionsArt = art("noExtensions", [
  panel(X(0), win(rows(2, true)), { w: 1.9, h: 1.3 }),
  crate(X(3.55), { ghost: true, icon: Puzzle }),
]);

export const ExtensionsFailedArt = art("extensionsFailed", [
  sign(X(0), Puzzle, { s: 1.4 }),
  badge(X(1.75, 1.7), TriangleAlert),
]);
