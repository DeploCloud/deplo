import type { createTranslator } from "next-intl";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import type { Messages } from "@/lib/i18n/catalog";
import type { DestinationStatus } from "@/lib/types/backup";
import type { DatabaseStatus } from "@/lib/types/database";
import type { DeploymentStatus } from "@/lib/types/deployment";
import type { DomainStatus } from "@/lib/types/domain";
import type { ServerStatus } from "@/lib/types/server";
import { Ping } from "@/components/motion/loops";
import { Pulse } from "@/components/motion/pulse";

type AnyStatus =
  | DeploymentStatus
  | DatabaseStatus
  | DomainStatus
  | ServerStatus
  | DestinationStatus
  | "active"
  | "idle"
  | "starting"
  | "stopping"
  | "restoring"
  | "success"
  | "failed"
  | "never"
  | "running"
  | "restarting"
  | "unhealthy"
  | "unresponsive"
  | "down"
  | "unreachable"
  | "not_deployed"
  | "blocked"
  | "evicted"
  | "paused";

const COLORS: Record<string, string> = {
  ready: "bg-[var(--success)]",
  running: "bg-[var(--success)]",
  online: "bg-[var(--success)]",
  valid: "bg-[var(--success)]",
  connected: "bg-[var(--success)]",
  active: "bg-[var(--success)]",
  success: "bg-[var(--success)]",
  building: "bg-[var(--warning)]",
  queued: "bg-[var(--warning)]",
  starting: "bg-[var(--warning)]",
  stopping: "bg-[var(--warning)]",
  restoring: "bg-[var(--warning)]",
  provisioning: "bg-[var(--warning)]",
  pending: "bg-[var(--warning)]",
  unverified: "bg-[var(--warning)]",
  blocked: "bg-[var(--warning)]",
  evicted: "bg-muted-foreground",
  cloudflare: "bg-[var(--warning)]",
  restarting: "bg-[var(--warning)]",
  unhealthy: "bg-[var(--warning)]",
  unresponsive: "bg-[var(--warning)]",
  warning: "bg-[var(--warning)]",
  paused: "bg-[var(--warning)]",
  never: "bg-muted-foreground",
  error: "bg-destructive",
  failed: "bg-destructive",
  misconfigured: "bg-destructive",
  offline: "bg-destructive",
  down: "bg-destructive",
  unreachable: "bg-destructive",
  idle: "bg-muted-foreground",
  stopped: "bg-muted-foreground",
  canceled: "bg-muted-foreground",
  not_deployed: "bg-muted-foreground",
};

const PULSE = new Set([
  "building",
  "queued",
  "provisioning",
  "starting",
  "stopping",
  "restoring",
  "restarting",
]);

const VARIANTS: Record<
  string,
  "success" | "warning" | "destructive" | "muted"
> = {
  ready: "success",
  running: "success",
  online: "success",
  valid: "success",
  connected: "success",
  active: "success",
  success: "success",
  building: "warning",
  queued: "warning",
  starting: "warning",
  stopping: "warning",
  restoring: "warning",
  provisioning: "warning",
  pending: "warning",
  unverified: "warning",
  blocked: "warning",
  cloudflare: "warning",
  warning: "warning",
  paused: "warning",
  restarting: "warning",
  unhealthy: "warning",
  unresponsive: "warning",
  error: "destructive",
  failed: "destructive",
  misconfigured: "destructive",
  offline: "destructive",
  down: "destructive",
  unreachable: "destructive",
  never: "muted",
  idle: "muted",
  not_deployed: "muted",
  stopped: "muted",
  canceled: "muted",
};

export function StatusDot({
  status,
  className,
}: {
  status: AnyStatus;
  className?: string;
}) {
  return (
    <span className={cn("relative flex size-2.5 shrink-0", className)}>
      {PULSE.has(status) && (
        <Ping className={COLORS[status] ?? "bg-muted-foreground"} />
      )}
      <span
        className={cn(
          "relative inline-flex size-2.5 rounded-full transition-colors duration-300",
          COLORS[status] ?? "bg-muted-foreground",
        )}
      />
    </span>
  );
}

type StatusKey = keyof Messages["shared"]["status"];

// shared.status, from useTranslations or getTranslations.
type StatusWords = ReturnType<
  typeof createTranslator<Messages, "shared.status">
>;

const KEYS: Record<string, StatusKey> = {
  not_deployed: "notDeployed",
};

export function statusVariant(status: string) {
  return VARIANTS[status] ?? "muted";
}

export function statusLabel(
  status: string,
  t: StatusWords,
  labels?: Record<string, string>,
) {
  const own = labels?.[status];
  if (own != null) return own;
  const key = KEYS[status] ?? status;
  return t.has(key as StatusKey)
    ? t(key as StatusKey)
    : status.replace(/^\w/, (c) => c.toUpperCase());
}

export function StatusBadge({
  status,
  labels,
}: {
  status: AnyStatus;
  labels?: Record<string, string>;
}) {
  const t = useTranslations("shared.status");
  const key = String(status);
  return (
    <Pulse active={PULSE.has(key)}>
      <Badge variant={statusVariant(key)} className="gap-1.5 capitalize">
        <StatusDot status={status} />
        {statusLabel(key, t, labels)}
      </Badge>
    </Pulse>
  );
}
