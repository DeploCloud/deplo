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
        href: "/templates",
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
      },
    ],
  },
];
