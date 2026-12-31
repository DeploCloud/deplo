import {
  GitPullRequest,
  Timer,
  LayoutDashboard,
  Rocket,
  Logs,
  Settings,
  Activity,
  History,
  Braces,
  Globe,
  SquareTerminal,
  Archive,
  Settings2,
  HardDrive,
  ShieldCheck,
  SlidersHorizontal,
  Cpu,
  CircleArrowUp,
} from "lucide-react";

import { onSubRoute } from "./active-route";
import { backSection, itemIf, type NavItem, type NavSection } from "./nav-item";

export interface AppNavFlags {
  pathname: string;
  canManageEnv: boolean;
  canBackup: boolean;
  running: boolean;
  isGithubApp: boolean;
  previewsEnabled: boolean;
  cronsEnabled: boolean;
  logo?: string | null;
  consoleEnabled: boolean;
  storeManaged: boolean;
  extensions: NavItem[];
}

export function appNav(slug: string, f: AppNavFlags): NavSection[] {
  const base = `/apps/${slug}`;
  const on = (seg: string) => onSubRoute(f.pathname, base, seg);

  const items: NavItem[] = [
    {
      label: "overview",
      href: base,
      icon: LayoutDashboard,
      ...(f.logo !== undefined
        ? { mark: { kind: "app" as const, logo: f.logo } }
        : {}),
      tooltip: "appOverview",
      exact: true,
    },
    {
      label: "deployments",
      href: `${base}/deployments`,
      icon: Rocket,
      tooltip: "deploymentHistory",
    },
    ...itemIf((f.isGithubApp && f.previewsEnabled) || on("/pull-requests"), {
      label: "pullRequests",
      href: `${base}/pull-requests`,
      icon: GitPullRequest,
      tooltip: "previews",
      requires: "manage_previews",
    }),
    ...itemIf(f.cronsEnabled || on("/cron-jobs"), {
      label: "cronJobs",
      href: `${base}/cron-jobs`,
      icon: Timer,
      tooltip: "cronJobs",
      requires: "manage_crons",
    }),
    {
      label: "domains",
      href: `${base}/domains`,
      icon: Globe,
      tooltip: "domains",
    },
    ...itemIf(f.canManageEnv, {
      label: "environment",
      href: `${base}/environment`,
      icon: Braces,
      tooltip: "environment",
    }),
    ...itemIf(f.consoleEnabled && (f.running || on("/console")), {
      label: "console",
      href: `${base}/console`,
      icon: SquareTerminal,
      tooltip: "console",
      requires: "open_app_console",
    }),
    {
      label: "logs",
      href: `${base}/logs`,
      icon: Logs,
      tooltip: "appLogs",
      requires: "view_logs",
    },
    {
      label: "monitoring",
      href: `${base}/monitoring`,
      icon: Activity,
      tooltip: "liveUsage",
      requires: "view_metrics",
    },
    ...itemIf(f.canBackup || on("/backups"), {
      label: "backups",
      href: `${base}/backups`,
      icon: Archive,
      tooltip: "backups",
    }),
    {
      label: "activity",
      href: `${base}/activity`,
      icon: History,
      tooltip: "whoChanged",
      requires: "view_activity",
    },
    ...f.extensions,
    {
      label: "settings",
      href: `${base}/settings`,
      icon: Settings,
      tooltip: "appSettings",
      submenu: true,
    },
  ];

  return [backSection("backToOverview", "/", "toAllApps", true), { items }];
}

export function appSettingsNav(
  slug: string,
  isGithubApp = true,
  extensions: NavItem[] = [],
  storeManaged = false,
): NavSection[] {
  const base = `/apps/${slug}/settings`;
  return [
    backSection("backToApp", `/apps/${slug}`, "toAppOverview"),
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
        ...itemIf(storeManaged, {
          label: "updates",
          href: `${base}/updates`,
          icon: CircleArrowUp,
          tooltip: "appUpdates",
        }),
        {
          label: "deployments",
          href: `${base}/deployments`,
          icon: Rocket,
          tooltip: "deploySource",
        },
        {
          label: "pullRequests",
          href: `${base}/pull-requests`,
          icon: GitPullRequest,
          tooltip: "previewSettings",
          requires: "manage_previews",
          ...(isGithubApp ? {} : { disabledReason: "previewsNeedGithub" }),
        },
        {
          label: "storage",
          href: `${base}/storage`,
          icon: HardDrive,
          tooltip: "volumes",
        },
        {
          label: "resources",
          href: `${base}/resources`,
          icon: Cpu,
          tooltip: "limits",
        },
        {
          label: "access",
          href: `${base}/access`,
          icon: ShieldCheck,
          tooltip: "basicAuth",
          // Basic auth has its own Capability, holdable on this app alone (ADR-0016).
          requires: "manage_basic_auth",
        },
        {
          label: "advanced",
          href: `${base}/advanced`,
          icon: SlidersHorizontal,
          tooltip: "appAdvanced",
        },
        ...extensions,
      ],
    },
  ];
}
