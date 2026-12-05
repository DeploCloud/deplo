/* eslint-disable react/display-name -- a painter returns SVG for a face, it is not a component */
import {
  ArrowUp,
  Bot,
  Check,
  CircleUser,
  FileArchive,
  GitBranch,
  Globe,
  Link2Off,
  Mail,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldHalf,
  Milestone,
  Unlink,
} from "lucide-react";

import { MARK_PATH, MARK_VIEWBOX } from "@/components/logo";
import {
  SOURCE_ART,
  SOURCE_COPY,
  type GraphicSource,
} from "@/components/settings/migrations/sources";

import {
  app,
  art,
  badge,
  bare,
  block,
  crate,
  disc,
  draw,
  drive,
  icon,
  link,
  pairs,
  panel,
  person,
  phone,
  rows,
  server,
  sheet,
  sign,
  split,
  win,
  X,
  type Paint,
} from "./kit";

export const InvalidInviteArt = art(
  "An invitation whose link to its person is broken",
  [
    sign(X(0), Mail, { s: 1.1 }),
    link([X(1.2), X(2.2)]),
    person(X(2.7), { ghost: true }),
    badge(X(1.7, 0.25), Unlink),
  ],
);

export const InvalidSetupArt = art(
  "A setup page reached through a link that no longer works",
  [
    panel(X(0), win(rows(2)), { w: 1.6, h: 1.1 }),
    badge(X(1.6, 0.9, 0.3), Link2Off),
  ],
);

export const AccountArt = art("A person and their account card", [
  person(X(0)),
  panel(X(0.9), bare(split(icon(CircleUser, 0.9), rows(3))), { w: 1.6, h: 1 }),
]);

export const TwoFactorArt = art("A phone vouching for a sign-in", [
  phone(X(0), icon(ShieldCheck)),
  link([X(0.8), X(1.7)]),
  panel(X(1.8), win(pairs(1, true)), { w: 1.4, h: 1 }),
]);

export const AgentsArt = art("An AI agent reaching an app", [
  sign(X(0), Bot),
  link([X(1.1), X(2.1)], { arrow: true }),
  app(X(3.2)),
]);

export const NotificationsArt = art("A server sending an alert to a phone", [
  server(X(0), { units: 2 }),
  link([X(1.4), X(2.3)], { arrow: true }),
  phone(X(2.4), rows(3)),
]);

export const PanelMoveArt = art(
  "Deplo moving from one server to a new address",
  [
    server(X(0)),
    link([X(1.4), X(2.6)], { arrow: true }),
    server(X(3.8), { ghost: true }),
    badge(X(2, 0.3), Globe),
  ],
);

export const UpdatesArt = art(
  "A server and the versions it has moved through",
  [
    server(X(0)),
    link([X(1.4), X(4.6)], { solid: true }),
    disc(X(2.4), 0.3, Milestone),
    disc(X(3.7), 0.3, Milestone),
    badge(X(1.1, 1.4, 0.5), ArrowUp),
  ],
);

export const LeftoverDiskArt = art(
  "A disk with outlines of what the last platform left on it",
  [
    block(X(0), [1.6, 1.2, 0.45], { left: drive }),
    crate(X(2.5), { ghost: true, size: [0.7, 0.6, 0.5] }),
    crate(X(4), { ghost: true, size: [0.7, 0.6, 0.5] }),
  ],
);

export const AuthenticatorArt = art("A phone showing a six-digit code", [
  phone(X(0), (a) =>
    [0, 1, 2, 3, 4, 5].map((i) => (
      <circle
        key={i}
        cx={a.x + (a.w * (i + 0.5)) / 6}
        cy={a.y + a.h / 2}
        r={1.4}
      />
    )),
  ),
]);

export const UploadArt = art("An archive with an arrow to the app it becomes", [
  crate(X(0), { icon: FileArchive }),
  link([X(1.2), X(2.3)], { arrow: true }),
  app(X(3.4), { ghost: true }),
]);

export const RepoSearchArt = art(
  "A repository and a magnifier looking for it",
  [crate(X(0), { icon: GitBranch }), badge(X(1.2, 0.8, 0.5), Search)],
);

const agent = (ghost: boolean) =>
  panel(X(0), bare(icon(Bot, 0.8)), { ghost, w: 1.3, h: 1 });
const CONNECT = {
  idle: art("An AI agent outline and Deplo, not connected", [
    agent(true),
    server(X(2.9)),
  ]),
  picked: art("An AI agent picked, not connected to Deplo yet", [
    agent(false),
    link([X(1.4), X(2.8)]),
    server(X(2.9)),
  ]),
  reaching: art("An AI agent reaching Deplo", [
    agent(false),
    link([X(1.4), X(2.8)], { arrow: true, pulse: true }),
    server(X(2.9)),
  ]),
  connected: art("An AI agent connected to Deplo", [
    agent(false),
    link([X(1.4), X(2.8)], { solid: true }),
    server(X(2.9)),
    badge(X(2.1, 0.25), Check),
  ]),
};
export type ConnectState = keyof typeof CONNECT;

export function ConnectArt({
  state = "idle",
  className,
}: {
  state?: ConnectState;
  className?: string;
}) {
  const Art = CONNECT[state];
  return <Art className={className} />;
}

type Mark = { viewBox: string; paths: { d: string; transform?: string }[] };
const DEPLO_MARK: Mark = { viewBox: MARK_VIEWBOX, paths: [{ d: MARK_PATH }] };
const markOf =
  (m: Mark): Paint =>
  (w, h) => (
    <svg
      x={w * 0.18}
      y={h * 0.2}
      width={w * 0.64}
      height={h * 0.6}
      viewBox={m.viewBox}
      overflow="visible"
    >
      {m.paths.map((p, i) => (
        <path key={i} d={p.d} transform={p.transform} />
      ))}
    </svg>
  );
const sourceMark = (kind: GraphicSource): Paint =>
  kind === "unknown"
    ? (w, h) => (
        <>
          {markOf(SOURCE_ART.dokploy)(w / 2, h)}
          <g transform={`translate(${w / 2} 0)`}>
            {markOf(SOURCE_ART.coolify)(w / 2, h)}
          </g>
        </>
      )
    : markOf(kind === "deplo" ? DEPLO_MARK : SOURCE_ART[kind ?? "panel"]);

function migrationLabel(state: MigrationState, kind: GraphicSource) {
  if (kind === "unknown")
    return "A Dokploy or a Coolify server and a Deplo server, not yet linked";
  const n = !kind
    ? "panel"
    : kind === "deplo"
      ? "old Deplo"
      : SOURCE_COPY[kind].name;
  return {
    connect: `The ${n} server and a Deplo server, not yet linked`,
    install: `A line being run from the ${n} server toward Deplo`,
    review: `What the ${n} server holds, listed before the move`,
    moving: `Crates travelling from the ${n} server to Deplo`,
    done: `Everything moved over from the ${n} server to Deplo`,
  }[state];
}

export type MigrationState =
  "connect" | "install" | "review" | "moving" | "done";

/** The server being left on the left, Deplo on the right, the move between them. */
export function MigrationArt({
  state = "connect",
  kind = null,
  className,
}: {
  state?: MigrationState;
  kind?: GraphicSource;
  className?: string;
}) {
  const from = (ghost = false) =>
    server(X(0), { ghost, right: sourceMark(kind) });
  const to = (s = 3.8, ghost = false) =>
    server(X(s), { ghost, right: markOf(DEPLO_MARK) });
  const parts = {
    connect: [from(), link([X(1.4), X(2.6)]), to(3.8, true)],
    install: [from(), link([X(1.4), X(2.6)], { pulse: true }), to()],
    review: [from(), sheet(X(1.5), rows(3), { w: 1, d: 0.8 }), to()],
    moving: [
      from(),
      link([X(1.4), X(4.6)], { arrow: true, pulse: true }),
      crate(X(2.7), { size: [0.6, 0.5, 0.4] }),
      to(5),
    ],
    done: [
      from(true),
      link([X(1.4), X(2.6)], { solid: true }),
      to(),
      badge(X(4.9, 1.4, 0.5), Check),
    ],
  }[state];
  return draw(migrationLabel(state, kind), parts, className);
}

const bar = (s: number, h: number, ghost: boolean) =>
  block(X(s), [0.4, 0.4, h], {}, { ghost });
const SECURITY = {
  weak: art("A shield with one bar of three", [
    sign(X(0), ShieldAlert),
    bar(1.4, 0.3, false),
    bar(2.1, 0.55, true),
    bar(2.8, 0.8, true),
  ]),
  good: art("A shield with two bars of three", [
    sign(X(0), ShieldHalf),
    bar(1.4, 0.3, false),
    bar(2.1, 0.55, false),
    bar(2.8, 0.8, true),
  ]),
  strong: art("A shield with all three bars", [
    sign(X(0), ShieldCheck),
    bar(1.4, 0.3, false),
    bar(2.1, 0.55, false),
    bar(2.8, 0.8, false),
  ]),
};
export type SecurityLevel = keyof typeof SECURITY;

export function SecurityArt({
  level,
  className,
}: {
  level: SecurityLevel;
  className?: string;
}) {
  const Art = SECURITY[level];
  return <Art className={className} />;
}
