/* eslint-disable react/display-name -- a painter returns SVG for a face, it is not a component */
import {
  Archive,
  CalendarClock,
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
  block,
  code,
  crate,
  db,
  drive,
  disc,
  floor,
  link,
  pairs,
  panel,
  sheet,
  sign,
  term,
  win,
  X,
  type Paint,
} from "./kit";

const toggle =
  (on: boolean): Paint =>
  (w, h) => (
    <>
      <rect
        x={w * 0.2}
        y={h * 0.25}
        width={w * 0.6}
        height={h * 0.5}
        rx={h * 0.25}
      />
      <circle
        cx={on ? w * 0.8 - h * 0.25 : w * 0.2 + h * 0.25}
        cy={h / 2}
        r={h * 0.15}
      />
    </>
  );

const calendar = (a: { x: number; y: number; w: number; h: number }) => (
  <path
    d={
      [1, 2, 3].map((i) => `M${a.x + (a.w * i) / 4} ${a.y}v${a.h}`).join("") +
      [1, 2].map((i) => `M${a.x} ${a.y + (a.h * i) / 3}h${a.w}`).join("")
    }
  />
);

export const NoDatabasesArt = art("noDatabases", [
  floor([-0.4, -1.4, 0], 2.8, 2.8),
  db(X(0, 0, 0), { ghost: true, r: 0.6, h: 1.2 }),
  badge(X(1.1, 0.6, 0.9), Plus),
]);

export const NoDestinationsArt = art("noDestinations", [
  db(X(0)),
  link([X(0.9), X(2.1)], { arrow: true }),
  block(X(3), [1.3, 1, 0.4], { left: drive }, { ghost: true }),
]);

export const NoBackupsScheduledArt = art("noBackupsScheduled", [
  db(X(0), { top: Clock }),
  sign(X(1.3), CalendarClock, { ghost: true }),
]);

export const NoSchedulesArt = art("noSchedules", [
  sheet(X(0), calendar, { w: 1.6, d: 1.2 }),
  crate(X(2.3), { ghost: true, size: [0.8, 0.6, 0.5] }),
]);

export const NoBackupsArt = art("noBackups", [
  db(X(0)),
  link([X(0.9), X(2.1)], { arrow: true }),
  crate(X(3), { ghost: true, icon: Archive }),
]);

export const NoMatchingBackupsArt = art("noMatchingBackups", [
  crate(X(0), { icon: Archive }),
  crate(X(2.1)),
  badge(X(3.4, 0.8, 0.6), SearchX),
]);

export const DbNoAppsArt = art("dbNoApps", [
  db(X(0)),
  link([X(0.9), X(2.1)]),
  app(X(3.2), { ghost: true }),
]);

export const DbNotRunningArt = art("dbNotRunning", [
  db(X(0)),
  panel(X(1.2), bare(term(2)), { w: 1.3, h: 0.95 }),
  badge(X(0.6, 1.2, 0.3), PowerOff),
]);

export const NoMatchingDatabasesArt = art("noMatchingDatabases", [
  db(X(0)),
  db(X(1.8), { h: 0.75, bands: 1 }),
  badge(X(2.8, 0.7, 0.6), SearchX),
]);

export const NoMatchingDestinationsArt = art("noMatchingDestinations", [
  block(X(0), [1.3, 1, 0.4], { left: drive }),
  crate(X(2.3), { size: [0.9, 0.9, 0.7] }),
  badge(X(3.6, 0.8, 0.6), SearchX),
]);

export const EnvNoDatabasesArt = art("envNoDatabases", [
  floor([-0.6, -1.9, 0], 3.4, 3.4),
  app(X(-0.4)),
  db(X(2.4), { ghost: true }),
]);

export const FilteredNoDatabasesArt = art("filteredNoDatabases", [
  db(X(0), { ghost: true }),
  sign(X(1.2), ListFilter, { s: 0.8 }),
]);

export const CronsOffArt = art("cronsOff", [
  disc(X(0), 0.55, Clock),
  block(X(1.3), [1.1, 0.5, 0.34], { left: toggle(false) }),
]);

export const ConsoleOffArt = art("consoleOff", [
  panel(X(0), win(term(1)), { w: 1.5, h: 1.1 }),
  block(X(2.2), [1.1, 0.5, 0.34], { left: toggle(false) }),
]);

export const NoCronJobsArt = art("noCronJobs", [
  disc(X(0), 0.55, Clock),
  link([X(1), X(4.6)], { solid: true }),
  ...[1.8, 2.8, 3.8].map((s) => disc(X(s), 0.2, undefined, { ghost: true })),
]);

export const NoAppsForVarsArt = art("noAppsForVars", [
  app(X(0), { ghost: true }),
  panel(X(1.7), bare(code(2)), { w: 1, h: 0.8 }),
]);

export const NoAppVarsArt = art("noAppVars", [
  app(X(0), { body: pairs(2, false, true) }),
  badge(X(1.4, 0.7, 0.8), Plus),
]);

export const NoMatchingAppVarsArt = art("noMatchingAppVars", [
  panel(X(0), bare(pairs(3)), { w: 1.6, h: 1.1 }),
  badge(X(1.6, 0.4, 0.4), SearchX),
]);

export const NoEnvVarsArt = art("noEnvVars", [
  app(X(0)),
  link([X(1.3), X(2)]),
  panel(X(2.1), bare(pairs(3, false, true)), { ghost: true, w: 1.2, h: 1.3 }),
]);

export const NoMatchingEnvVarsArt = art("noMatchingEnvVars", [
  panel(X(0), bare(code(2)), { w: 1.5, h: 1.1 }),
  badge(X(1.5, 0.3, 0.4), SearchX),
]);

export const NoSharedVarsDialogArt = art("noSharedVarsDialog", [
  sign(X(0), Share2),
  sheet(X(1.5), pairs(2, false, true), { ghost: true, w: 1.3, d: 1 }),
]);

export const NoSharedVarsArt = art("noSharedVars", [
  app(X(-0.2), { ghost: true }),
  link([X(1.1), X(1.8)]),
  panel(X(1.9), bare(pairs(3, true)), { w: 1.2, h: 1 }),
  link([X(3.2), X(3.9)]),
  app(X(5), { ghost: true }),
]);

export const NoMatchingSharedVarsArt = art("noMatchingSharedVars", [
  sheet(X(0), pairs(3, true), { w: 1.5, d: 1.1 }),
  sign(X(1.9), Share2, { s: 0.7 }),
  badge(X(2.6, 0.9, 0.4), SearchX),
]);
