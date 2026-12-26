import {
  ArrowUp,
  CloudOff,
  History,
  Key,
  LayoutTemplate,
  Plug,
  Plus,
  SearchX,
  TriangleAlert,
  Unplug,
} from "lucide-react";

import {
  app,
  art,
  badge,
  bare,
  bars,
  box,
  chart,
  crate,
  globe,
  icon,
  link,
  panel,
  person,
  rows,
  server,
  sheet,
  sign,
  split,
  win,
  back,
  X,
} from "./kit";

export const ActivityNoneArt = art("activityNone", [
  panel(X(0), bare(rows(4, true)), { w: 1.7, h: 1.5 }),
  person(X(3.1)),
]);

export const ActivityNoMatchArt = art("activityNoMatch", [
  panel(X(0), bare(rows(4)), { w: 1.7, h: 1.5 }),
  badge(X(2.2, 1.9), SearchX),
]);

export const ScopedActivityNoneArt = art("scopedActivityNone", [
  sheet(X(0), rows(4, true), { w: 1.4, h: 1.6 }),
  badge(X(0.85, 0.3), History),
]);

export const ScopedActivityNoMatchArt = art("scopedActivityNoMatch", [
  back(sheet(X(0.45, 0.35), rows(4, true), { ghost: true, w: 1.4, h: 1.5 })),
  sheet(X(0), rows(4), { w: 1.4, h: 1.5 }),
  badge(X(1.35, 2.2), SearchX),
]);

export const MonitoringNoServersArt = art("monitoringNoServers", [
  server(X(0), { ghost: true }),
  panel(X(1.15), bare(chart([0.5, 0.5, 0.5], true)), { w: 1.6, h: 1.1 }),
]);

export const NoLiveMetricsArt = art("noLiveMetrics", [
  server(X(0)),
  link([X(1), X(1.85)]),
  panel(X(1.95), win(chart([0.3, 0.3, 0.3, 0.3], true)), { w: 2, h: 1.35 }),
]);

export const UpdateAgentArt = art("updateAgent", [
  server(X(0)),
  badge(X(0.85, 1.6), ArrowUp),
]);

export const NoMetricsYetArt = art("noMetricsYet", [
  app(X(0)),
  panel(X(1.4), win(bars([0.3, 0.6, 0.45, 0.8], true)), { w: 2, h: 1.35 }),
]);

export const CollectingArt = art("collecting", [
  app(X(0)),
  link([X(1.2), X(2.1)], { arrow: true, pulse: true }),
  panel(X(2.3), win(chart([0.2, 0.45, 0.35])), { w: 2, h: 1.35 }),
]);

export const NoServersArt = art("noServers", [
  server(X(0), { ghost: true }),
  link([X(1), X(2)]),
  sign(X(2.1), Plug),
]);

export const NoMatchingServersArt = art("noMatchingServers", [
  server(X(0)),
  server(X(2), { units: 2 }),
  badge(X(2.85, 1.15), SearchX),
]);

export const HostUnavailableArt = art("hostUnavailable", [
  server(X(0)),
  link([X(0.9), X(2.55)]),
  sign(X(2.55), Plug, { ghost: true }),
  badge(X(1.7, 0.71), Unplug),
]);

export const WorkloadsErrorArt = art("workloadsError", [
  server(X(0)),
  badge(X(0.85, 1.6), TriangleAlert),
]);

export const WorkloadsEmptyArt = art("workloadsEmpty", [
  server(X(0)),
  crate(X(1.75), { ghost: true, w: 54, h: 42 }),
  crate(X(3.05), { ghost: true, w: 54, h: 42 }),
]);

export const NoMatchingMembersArt = art("noMatchingMembers", [
  person(X(0)),
  person(X(1.45)),
  person(X(2.9)),
  badge(X(3.45, 1.1), SearchX),
]);

export const NoMatchingUsersArt = art("noMatchingUsers", [
  person(X(0)),
  sheet(X(1.65), rows(3)),
  badge(X(2.4, 1.5), SearchX),
]);

export const NoTokensArt = art("noTokens", [
  panel(X(0), bare(split(icon(Key, 0.9), rows(2, true))), {
    w: 2,
    h: 1.15,
  }),
  badge(X(2.6, 1.45), Plus),
]);

export const TemplateGoneArt = art("templateGone", [
  crate(X(0), { ghost: true, icon: LayoutTemplate }),
  badge(X(0.8, 1.3), CloudOff),
]);

export const CatalogOfflineArt = art("catalogOffline", [
  globe(X(0)),
  link([X(0.8), X(3)]),
  server(X(3.85)),
  badge(X(1.9, 0.71), CloudOff),
]);

export const NoTemplatesMatchArt = art("noTemplatesMatch", [
  ...[0, 1.35, 2.7].map((s) =>
    box(X(s), 52, 52, () => <path d="M13 38h26" />, { ghost: true, q: 11 }),
  ),
  badge(X(3.25, 1.05), SearchX),
]);

export const PaletteEmptyArt = art("paletteEmpty", [
  box(X(0, 1.5), 160, 28, () => (
    <>
      <circle cx={17} cy={13} r={5} />
      <path d="M20.5 16.5l4 4M36 14h48" />
    </>
  )),
  box(X(0, 0.75), 160, 28, () => <path d="M14 14h90" />, { ghost: true }),
  box(X(0), 160, 28, () => <path d="M14 14h64" />, { ghost: true }),
]);

export const NoTeamPlanArt = art("noTeamPlan", [
  server(X(0)),
  panel(X(1.2), win(bars([0.35, 0.6, 0.25, 0.5], true)), { w: 1.9, h: 1.3 }),
]);
