import {
  ArrowUp,
  CloudOff,
  History,
  Key,
  LayoutTemplate,
  Plug,
  Plus,
  Search,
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
  block,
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
  X,
} from "./kit";

export const ActivityNoneArt = art("activityNone", [
  panel(X(0), bare(rows(4, true)), { w: 1.5, h: 1.3 }),
  person(X(2.2)),
]);

export const ActivityNoMatchArt = art("activityNoMatch", [
  panel(X(0), bare(rows(4)), { w: 1.5, h: 1.3 }),
  badge(X(1.5, 1.1, 0.3), SearchX),
]);

export const ScopedActivityNoneArt = art("scopedActivityNone", [
  sheet(X(0), rows(3, true), { w: 1.4, d: 1 }),
  badge(X(1.4, 0.4, 0.6), History),
]);

export const ScopedActivityNoMatchArt = art("scopedActivityNoMatch", [
  sheet(X(0), rows(4), { w: 1.4, d: 1 }),
  sheet(X(0.3, 0, 1.3), rows(2, true), { ghost: true, w: 1.4, d: 0.5 }),
  badge(X(1.6, 0.4, 0.8), SearchX),
]);

export const MonitoringNoServersArt = art("monitoringNoServers", [
  server(X(0), { ghost: true }),
  panel(X(1.7), bare(chart([0.5, 0.5, 0.5], true)), { w: 1.1, h: 0.85 }),
]);

export const NoLiveMetricsArt = art("noLiveMetrics", [
  server(X(0)),
  link([X(1.4), X(2.3)]),
  panel(X(2.4), win(chart([0.3, 0.3, 0.3, 0.3], true)), { w: 1.7, h: 1.15 }),
]);

export const UpdateAgentArt = art("updateAgent", [
  server(X(0)),
  badge(X(1.1, 1.4, 0.5), ArrowUp),
]);

export const NoMetricsYetArt = art("noMetricsYet", [
  app(X(0)),
  panel(X(2.4), win(bars([0.3, 0.6, 0.45, 0.8], true)), { w: 1.8, h: 1.2 }),
]);

export const CollectingArt = art("collecting", [
  app(X(0)),
  link([X(1.3), X(2.3)], { arrow: true, pulse: true }),
  panel(X(2.4), win(chart([0.2, 0.45, 0.35])), { w: 1.8, h: 1.2 }),
]);

export const NoServersArt = art("noServers", [
  server(X(0), { ghost: true }),
  link([X(1.4), X(2.4)]),
  sign(X(2.5), Plug),
]);

export const NoMatchingServersArt = art("noMatchingServers", [
  server(X(0)),
  server(X(2.4), { units: 2 }),
  badge(X(3.8, 0.9, 0.6), SearchX),
]);

export const HostUnavailableArt = art("hostUnavailable", [
  server(X(0), { units: 2 }),
  link([X(1.4), X(2.6)]),
  badge(X(2, 0.2), Unplug),
]);

export const WorkloadsErrorArt = art("workloadsError", [
  server(X(0)),
  badge(X(1.1, 1.4, 0.5), TriangleAlert),
]);

export const WorkloadsEmptyArt = art("workloadsEmpty", [
  server(X(0)),
  block(X(0.15, 1.26, 0.1), [0.45, 0.4, 0.3], {}, { ghost: true }),
  block(X(0.15, 1.26, 0.6), [0.45, 0.35, 0.3], {}, { ghost: true }),
]);

export const NoMatchingMembersArt = art("noMatchingMembers", [
  person(X(0)),
  person(X(1.1)),
  person(X(2.2)),
  badge(X(3, 1, 0.3), SearchX),
]);

export const NoMatchingUsersArt = art("noMatchingUsers", [
  person(X(0)),
  sheet(X(0.9), rows(3), { w: 1.2, d: 0.9 }),
  badge(X(2.2, 0.4, 0.5), SearchX),
]);

export const NoTokensArt = art("noTokens", [
  panel(X(0), bare(split(icon(Key, 0.9), rows(2, true))), {
    w: 1.6,
    h: 1,
  }),
  badge(X(1.6, 0.8, 0.3), Plus),
]);

export const TemplateGoneArt = art("templateGone", [
  crate(X(0), { ghost: true, icon: LayoutTemplate }),
  badge(X(1.1, 0.7, 0.5), CloudOff),
]);

export const CatalogOfflineArt = art("catalogOffline", [
  globe(X(0)),
  link([X(1), X(2.3)]),
  server(X(3.4)),
  badge(X(1.65, 0.25), CloudOff),
]);

export const NoTemplatesMatchArt = art("noTemplatesMatch", [
  ...[0, 1.5, 3].map((s) => block(X(s), [0.8, 0.7, 0.3], {}, { ghost: true })),
  badge(X(3.9, 0.6, 0.5), SearchX),
]);

export const PaletteEmptyArt = art("paletteEmpty", [
  sheet(X(0), split(icon(Search, 0.9), rows(1)), { w: 1.8, d: 0.45 }),
  sheet(X(0, 0, 0.65), rows(1, true), { ghost: true, w: 1.8, d: 0.45 }),
  sheet(X(0, 0, 1.3), rows(1, true), { ghost: true, w: 1.8, d: 0.45 }),
]);

export const NoTeamPlanArt = art("noTeamPlan", [
  server(X(0), { units: 3 }),
  panel(X(2.3), win(bars([0.35, 0.6, 0.25, 0.5], true)), { w: 1.6, h: 1.1 }),
]);
