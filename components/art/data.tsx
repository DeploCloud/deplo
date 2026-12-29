/* eslint-disable react/display-name -- a painter returns SVG for a face, it is not a component */
import {
  Archive,
  Clock,
  ListFilter,
  Plus,
  PowerOff,
  SearchX,
  Share2,
} from "lucide-react";

import {
  app,
  art,
  badge,
  bare,
  box,
  code,
  crate,
  db,
  disc,
  link,
  pairs,
  panel,
  piece,
  front,
  back,
  sheet,
  sign,
  term,
  win,
  X,
  ground,
  zone,
  type Paint,
} from "./kit";

const toggle =
  (on: boolean): Paint =>
  (w, h) => <circle cx={on ? w - h / 2 : h / 2} cy={h / 2} r={h / 2 - 7} />;

const calendar = (a: { x: number; y: number; w: number; h: number }) => (
  <path
    d={
      [1, 2, 3].map((i) => `M${a.x + (a.w * i) / 4} ${a.y}v${a.h}`).join("") +
      [1, 2].map((i) => `M${a.x} ${a.y + (a.h * i) / 3}h${a.w}`).join("")
    }
  />
);

const CELLS = Array.from({ length: 12 }, (_, i) => [i % 4, Math.floor(i / 4)]);

/** The front of a disk: a slot and two lights. */
const drive: Paint = (w, h) => (
  <>
    <path d={`M12 ${h / 2}H${w * 0.55}`} />
    <circle cx={w - 26} cy={h / 2} r={2} strokeDasharray="none" />
    <circle cx={w - 14} cy={h / 2} r={2} strokeDasharray="none" />
  </>
);

export const NoDatabasesArt = art("noDatabases", [
  ground(X(0), 150),
  db(X(0), { ghost: true, w: 84, h: 96 }),
  badge(X(0.88, 1.85), Plus),
]);

export const NoDestinationsArt = art("noDestinations", [
  db(X(0)),
  link([X(0.85), X(1.95)], { arrow: true }),
  box(X(3.1), 92, 42, drive, { ghost: true }),
  box(X(3.1, 0.95), 92, 32, drive, { ghost: true }),
]);

export const NoBackupsScheduledArt = art("noBackupsScheduled", [
  back(
    box(X(0), 124, 108, (w: number) => (
      <>
        <path d={`M0 26H${w}M30 -7V9M94 -7V9`} />
        {CELLS.map(([x, y], i) => (
          <rect
            key={i}
            x={12 + x * 27}
            y={36 + y * 23}
            width={19}
            height={15}
            rx={3}
            strokeDasharray={i > 5 ? "3 4" : undefined}
          />
        ))}
      </>
    )),
  ),
  front(
    piece(
      X(1.25, -0.25),
      58,
      58,
      <>
        <circle cx={29} cy={29} r={29} />
        <path d="M29 11V29L40 36" />
      </>,
      <circle cx={29} cy={29} r={29} />,
    ),
  ),
]);

export const NoSchedulesArt = art("noSchedules", [
  sheet(X(0), calendar, { w: 1.7, h: 1.35 }),
  crate(X(2.05), { ghost: true, w: 62, h: 50 }),
]);

export const NoBackupsArt = art("noBackups", [
  db(X(0)),
  link([X(0.85), X(1.85)], { arrow: true }),
  crate(X(2.85), { ghost: true, icon: Archive }),
]);

export const NoMatchingBackupsArt = art("noMatchingBackups", [
  crate(X(0), { icon: Archive }),
  crate(X(1.85)),
  badge(X(2.65, 1.3), SearchX),
]);

export const DbNoAppsArt = art("dbNoApps", [
  db(X(0)),
  link([X(0.85), X(1.8)]),
  app(X(3), { ghost: true }),
]);

export const DbNotRunningArt = art("dbNotRunning", [
  db(X(0)),
  panel(X(0.95), bare(term(2)), { w: 1.7, h: 1.2 }),
  badge(X(0.65, 1.6), PowerOff),
]);

export const NoMatchingDatabasesArt = art("noMatchingDatabases", [
  db(X(0)),
  db(X(1.7), { h: 62, bands: 1 }),
  badge(X(2.4, 1.25), SearchX),
]);

export const NoMatchingDestinationsArt = art("noMatchingDestinations", [
  box(X(0), 92, 42, drive),
  crate(X(2)),
  badge(X(2.8, 1.3), SearchX),
]);

export const EnvNoDatabasesArt = art("envNoDatabases", [
  zone(X(1.1, -0.3), 226, 118),
  app(X(0.05)),
  db(X(2.25), { ghost: true }),
]);

export const FilteredNoDatabasesArt = art("filteredNoDatabases", [
  db(X(0), { ghost: true }),
  sign(X(0.95), ListFilter),
]);

export const CronsOffArt = art("cronsOff", [
  disc(X(0), 36, Clock),
  box(X(1.85, 0.36), 70, 34, toggle(false), { q: 17 }),
]);

export const ConsoleOffArt = art("consoleOff", [
  panel(X(0), win(term(1)), { w: 1.8, h: 1.25 }),
  box(X(3.4, 0.4), 70, 34, toggle(false), { q: 17 }),
]);

export const NoCronJobsArt = art("noCronJobs", [
  piece(
    X(0),
    92,
    92,
    <>
      <circle cx={46} cy={46} r={46} />
      <path d="M46 16V46L66 58M46 7V11M46 81V85M7 46H11M81 46H85" />
    </>,
  ),
  ...[0, 1, 2].map((i) =>
    box(
      X(2.15, 1.34 - i * 0.67),
      82,
      25,
      () => (
        <>
          <circle cx={13} cy={12.5} r={2} strokeDasharray="none" />
          <path d={`M23 12.5h${[44, 32, 40][i]}`} />
        </>
      ),
      { q: 6, ghost: i > 0 },
    ),
  ),
]);

export const NoAppsForVarsArt = art("noAppsForVars", [
  app(X(0), { ghost: true }),
  panel(X(1.35), bare(code(2)), { w: 1.4, h: 1.1 }),
]);

export const NoAppVarsArt = art("noAppVars", [
  app(X(0), { body: pairs(2, false, true) }),
  badge(X(1.04, 1.5), Plus),
]);

export const NoMatchingAppVarsArt = art("noMatchingAppVars", [
  panel(X(0), bare(pairs(3)), { w: 2, h: 1.3 }),
  badge(X(2.6, 1.65), SearchX),
]);

export const NoEnvVarsArt = art("noEnvVars", [
  app(X(0)),
  link([X(1.15), X(2)]),
  panel(X(2.1), bare(pairs(3, false, true)), { ghost: true, w: 1.6, h: 1.4 }),
]);

export const NoMatchingEnvVarsArt = art("noMatchingEnvVars", [
  panel(X(0), bare(code(3)), { w: 1.8, h: 1.35 }),
  badge(X(2.35, 1.7), SearchX),
]);

export const NoSharedVarsDialogArt = art("noSharedVarsDialog", [
  sign(X(0), Share2),
  sheet(X(2.5), pairs(3, false, true), { ghost: true, w: 1.7, h: 1.2 }),
]);

export const NoSharedVarsArt = art("noSharedVars", [
  app(X(0), { ghost: true }),
  link([X(1.12), X(1.75)]),
  panel(X(1.85), bare(pairs(3, true)), { w: 1.5, h: 1.25 }),
  link([X(3.95), X(4.6)]),
  app(X(5.7), { ghost: true }),
]);

export const NoMatchingSharedVarsArt = art("noMatchingSharedVars", [
  sheet(X(0), pairs(3, true), { w: 1.8, h: 1.2 }),
  sign(X(1.35), Share2, { s: 0.85 }),
  badge(X(2.45, 1.15), SearchX),
]);
