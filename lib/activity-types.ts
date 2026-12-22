import {
  Activity as ActivityIcon,
  Archive,
  Bot,
  Box,
  Boxes,
  Brush,
  Database,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Plug,
  Puzzle,
  Rocket,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Users,
  type LucideIcon,
} from "lucide-react";

import type { Messages } from "./i18n/catalog";
import type { ActivityType } from "./types/activity";

type Words = Messages["monitoring"]["activity"];

// Copy in monitoring.activity.types.<key> and .groups.<group>.
export const ACTIVITY_TYPES: {
  value: ActivityType;
  key: keyof Words["types"];
  group: keyof Words["groups"];
  hint?: string;
  icon: LucideIcon;
}[] = [
  { value: "deployment", key: "deployment", group: "apps", icon: Rocket },
  { value: "app", key: "app", group: "apps", icon: Box },
  {
    value: "security_update",
    key: "securityUpdate",
    group: "apps",
    hint: "vulnerabilities cve",
    icon: ShieldAlert,
  },
  { value: "project", key: "project", group: "apps", icon: Boxes },
  { value: "domain", key: "domain", group: "apps", icon: Globe },
  {
    value: "env",
    key: "env",
    group: "apps",
    hint: "env",
    icon: KeyRound,
  },
  { value: "database", key: "database", group: "data", icon: Database },
  { value: "backup", key: "backup", group: "data", icon: Archive },
  {
    value: "s3",
    key: "s3",
    group: "data",
    hint: "S3",
    icon: HardDrive,
  },
  { value: "cron", key: "cron", group: "data", icon: Timer },
  { value: "member", key: "member", group: "team", icon: Users },
  {
    value: "security",
    key: "security",
    group: "team",
    hint: "passkeys",
    icon: ShieldCheck,
  },
  { value: "server", key: "server", group: "platform", icon: Server },
  {
    value: "integration",
    key: "integration",
    group: "platform",
    hint: "git registries",
    icon: Plug,
  },
  {
    value: "instance",
    key: "instance",
    group: "platform",
    icon: Settings,
  },
  { value: "cleanup", key: "cleanup", group: "platform", icon: Brush },
  { value: "monitoring", key: "monitoring", group: "platform", icon: Gauge },
  { value: "mcp", key: "mcp", group: "platform", icon: Bot },
  {
    value: "extension",
    key: "extension",
    group: "platform",
    icon: Puzzle,
  },
];

export const ACTIVITY_ICON: Record<string, LucideIcon> = Object.fromEntries(
  ACTIVITY_TYPES.map((t) => [t.value, t.icon]),
);

export const UNKNOWN_ACTIVITY_ICON = ActivityIcon;
