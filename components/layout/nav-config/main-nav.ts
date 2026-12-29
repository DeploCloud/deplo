import {
  LayoutGrid,
  Rocket,
  Logs,
  Database,
  LayoutTemplate,
  Activity,
  History,
  Braces,
} from "lucide-react";

import type { NavSection } from "./nav-item";

/** The nav's word for whoever may read a whole server's load: the shell only, never a check. */
export const SERVER_LOAD_NAV = "server_load";

export const NAV: NavSection[] = [
  {
    items: [
      {
        label: "overview",
        href: "/",
        icon: LayoutGrid,
        tooltip: "overview",
        exact: true,
      },
      {
        label: "deployments",
        href: "/deployments",
        icon: Rocket,
        tooltip: "deployments",
      },
      {
        label: "logs",
        href: "/logs",
        icon: Logs,
        tooltip: "logs",
        requires: "view_logs",
      },
    ],
  },
  {
    items: [
      {
        label: "storage",
        href: "/storage",
        icon: Database,
        tooltip: "storage",
      },
      {
        label: "variables",
        href: "/variables",
        icon: Braces,
        tooltip: "variables",
        requires: "manage_env",
      },
      {
        label: "templates",
        href: "/app-store",
        icon: LayoutTemplate,
        tooltip: "templates",
      },
    ],
  },
  {
    items: [
      {
        label: "activity",
        href: "/activity",
        icon: History,
        tooltip: "activity",
        requires: "view_activity",
      },
      {
        label: "monitoring",
        href: "/monitoring",
        icon: Activity,
        tooltip: "monitoring",
        requires: "view_metrics",
        requiresAny: [SERVER_LOAD_NAV],
      },
    ],
  },
];
