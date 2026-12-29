import {
  Timer,
  LayoutDashboard,
  Logs,
  Settings,
  Activity,
  History,
  SquareTerminal,
  Archive,
  Settings2,
  Network,
  SlidersHorizontal,
  Cpu,
} from "lucide-react";

import type { DatabaseType } from "@/lib/types/database";

import { onSubRoute } from "./active-route";
import { backSection, itemIf, type NavSection } from "./nav-item";

export function databaseNav(
  id: string,
  f: {
    pathname: string;
    consoleAcknowledged: boolean;
    cronsEnabled: boolean;
    logo?: string | null;
    type?: DatabaseType;
  },
): NavSection[] {
  const base = `/storage/databases/${id}`;
  const on = (seg: string) => onSubRoute(f.pathname, base, seg);
  const onConsole = on("/console");
  return [
    backSection("backToStorage", "/storage", "toStorage", true),
    {
      items: [
        {
          label: "overview",
          href: base,
          icon: LayoutDashboard,
          ...(f.type
            ? {
                mark: {
                  kind: "database" as const,
                  logo: f.logo ?? null,
                  type: f.type,
                },
              }
            : {}),
          tooltip: "dbOverview",
          exact: true,
        },
        {
          label: "logs",
          href: `${base}/logs`,
          icon: Logs,
          tooltip: "runtimeLogs",
          requires: "view_logs",
        },
        {
          label: "monitoring",
          href: `${base}/monitoring`,
          icon: Activity,
          tooltip: "liveUsage",
          requires: "view_metrics",
        },
        ...itemIf(f.consoleAcknowledged || onConsole, {
          label: "console",
          href: `${base}/console`,
          icon: SquareTerminal,
          tooltip: "console",
          requires: "open_database_console",
        }),
        ...itemIf(f.cronsEnabled || on("/cron-jobs"), {
          label: "cronJobs",
          href: `${base}/cron-jobs`,
          icon: Timer,
          tooltip: "cronJobs",
          requires: "manage_crons",
        }),
        {
          label: "backups",
          href: `${base}/backups`,
          icon: Archive,
          tooltip: "backups",
          requires: "manage_backups",
        },
        {
          label: "activity",
          href: `${base}/activity`,
          icon: History,
          tooltip: "whoChanged",
          requires: "view_activity",
        },
        {
          label: "settings",
          href: `${base}/settings`,
          icon: Settings,
          tooltip: "dbSettings",
          submenu: true,
        },
      ],
    },
  ];
}

export function databaseSettingsNav(id: string): NavSection[] {
  const base = `/storage/databases/${id}/settings`;
  return [
    backSection("backToDatabase", `/storage/databases/${id}`, "toDbOverview"),
    {
      iconless: true,
      items: [
        {
          label: "general",
          href: base,
          icon: Settings2,
          tooltip: "nameLogo",
          exact: true,
        },
        {
          label: "connection",
          href: `${base}/connection`,
          icon: Network,
          tooltip: "connection",
        },
        {
          label: "resources",
          href: `${base}/resources`,
          icon: Cpu,
          tooltip: "limits",
        },
        {
          label: "advanced",
          href: `${base}/advanced`,
          icon: SlidersHorizontal,
          tooltip: "dbAdvanced",
        },
      ],
    },
  ];
}
