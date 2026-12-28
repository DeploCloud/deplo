import {
  Server,
  Users,
  UsersRound,
  Building2,
  User,
  Package,
  GitBranch,
  Bell,
  KeyRound,
  ShieldCheck,
  Fingerprint,
  Bot,
  FileLock2,
  SlidersHorizontal,
  Puzzle,
  Gauge,
  FileSearch,
} from "lucide-react";

import { PlatformIcon } from "@/components/brand/platform-icon";
import { EXTENSION_SETTINGS_NAV } from "@/lib/extensions/settings-permission";

import { backSection, type NavSection } from "./nav-item";

/** The nav's word for a hosting Deplo: the shell only, never a check. */
export const HOSTING_NAV = "hosting";
/** The nav's word for a team with a Resources page: something limits it, or it holds addresses. */
export const RESOURCES_NAV = "team_resources";

export const SETTINGS_NAV: NavSection[] = [
  backSection("backToOverview", "/", "toOverview", true),
  {
    title: "team",
    items: [
      {
        label: "general",
        href: "/settings",
        icon: Building2,
        tooltip: "teamGeneral",
        exact: true,
      },
      {
        label: "members",
        href: "/settings/members",
        icon: Users,
        tooltip: "members",
      },
      {
        label: "roles",
        href: "/settings/roles",
        icon: ShieldCheck,
        tooltip: "roles",
      },
      {
        label: "resources",
        href: "/settings/resources",
        icon: Gauge,
        tooltip: "teamResources",
        requires: RESOURCES_NAV,
      },
      {
        label: "notifications",
        href: "/settings/notifications",
        icon: Bell,
        tooltip: "notifications",
        requires: "manage_notifications",
      },
      {
        label: "registries",
        href: "/settings/registries",
        icon: Package,
        tooltip: "registries",
        requires: "manage_registries",
      },
      {
        label: "git",
        href: "/settings/git",
        icon: GitBranch,
        tooltip: "git",
      },
    ],
  },
  {
    title: "account",
    items: [
      {
        label: "account",
        href: "/settings/account",
        icon: User,
        tooltip: "account",
      },
      {
        label: "preferences",
        href: "/settings/preferences",
        icon: SlidersHorizontal,
        tooltip: "preferences",
      },
      {
        label: "aiAgents",
        href: "/settings/agents",
        icon: Bot,
        tooltip: "agents",
        requires: "manage_mcp",
      },
      {
        label: "security",
        href: "/settings/security",
        icon: Fingerprint,
        tooltip: "security",
      },
      {
        label: "apiTokens",
        href: "/settings/tokens",
        icon: KeyRound,
        tooltip: "tokens",
      },
    ],
  },
  {
    title: "system",
    items: [
      {
        label: "servers",
        href: "/settings/servers",
        icon: Server,
        tooltip: "servers",
        requiresAdmin: true,
      },
      {
        label: "certificates",
        href: "/settings/certificates",
        icon: FileLock2,
        tooltip: "certificates",
        requiresAdmin: true,
      },
      {
        label: "users",
        href: "/settings/users",
        icon: Users,
        tooltip: "users",
        requiresAdmin: true,
      },
      {
        label: "teams",
        href: "/settings/teams",
        icon: UsersRound,
        tooltip: "teams",
        requiresAdmin: true,
      },
      {
        label: "networkLogs",
        href: "/settings/network-logs",
        icon: FileSearch,
        tooltip: "networkLogs",
        requires: HOSTING_NAV,
        requiresAdmin: true,
      },
      {
        label: "extensions",
        href: "/settings/extensions",
        icon: Puzzle,
        tooltip: "extensionSettings",
        requires: EXTENSION_SETTINGS_NAV,
      },
      {
        label: "instance",
        href: "/settings/platform",
        icon: PlatformIcon,
        tooltip: "instance",
        requiresAdmin: true,
      },
    ],
  },
];
