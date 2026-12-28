"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import {
  MoreHorizontal,
  Server as ServerIcon,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Bone } from "@/components/ui/skeleton";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { BrandMark } from "@/components/brand/brand-logo";
import type { ListView } from "@/components/shared/view-toggle";
import { ServerUseBadge } from "@/components/servers/server-role-badge";
import type { ServerFilterFields } from "@/components/servers/servers-toolbar";
import { useSlots } from "@/components/extensions/slot-context";
import { SlotBadge, SlotLines } from "@/components/extensions/slot-chips";
import { cn } from "@/lib/utils";
import { OneRow, type RowItem } from "@/components/shared/one-row";
import { AGENT_VERSION, type AgentReach } from "@/lib/version";
import { AgentVersionBadge, agentBadge } from "./agent-version-badge";
import { ServerHealthChip } from "./server-health-chip";
import {
  useServerHealth,
  type ServerHealthState,
} from "./server-health-provider";
import type { ServerUsage } from "@/lib/types/server";
import { ServerMenu } from "./server-menu";
import { useFormats } from "@/lib/i18n/format";
import { HOVER_REVEAL } from "@/components/motion/hover-reveal";

export type ServerCardData = ServerFilterFields & {
  id: string;
  name: string;
  ip: string;
  /** Where its link comes from; shown while it has no address of its own (ADR-0050). */
  connectedFrom?: string;
  isDeploHost: boolean;
  accessLabel: string;
  agentVersion: string | null;
  expected: string;
  reach: AgentReach;
  health: ServerHealthState;
  advice: string;
  uninstallPending: boolean;
  uninstallError: string | null;
  /** Its newest reading; null while it has none. */
  usage: ServerUsage | null;
  apps: number;
  /** Its disk is past 90% used: how full, and what takes it; empty otherwise. */
  diskWarning?: string;
  /** Hosting: Deplo refuses it, since it cannot keep customers' container users apart. */
  usersWarning?: string;
};

export function ServerStatus({ server }: { server: ServerCardData }) {
  return (
    <ServerHealthChip
      serverId={server.id}
      fallback={server.health}
      offlineAdvice={server.advice}
    />
  );
}

/** The card's badges, problems first: on one row, whatever does not fit folds into +N. */
function useServerBadgeItems(server: ServerCardData): RowItem[] {
  const t = useTranslations("servers");
  const ta = useTranslations("servers.agent");
  const tr = useTranslations("shared.serverRole");
  const agentUrgent =
    server.agentVersion !== null &&
    agentBadge(ta, server.agentVersion, server.expected, server.reach)
      .variant !== "muted";
  const items: (RowItem & { urgent?: boolean })[] = [];
  const agent = {
    key: "agent",
    node: (
      <AgentVersionBadge
        version={server.agentVersion}
        expected={server.expected}
        reach={server.reach}
      />
    ),
  };
  if (agentUrgent) items.push({ ...agent, urgent: true });
  if (server.isDeploHost)
    items.push({
      key: "host",
      node: (
        <Badge className="gap-1" title={t("card.hostTitle")}>
          <BrandMark size={12} className="text-current" />
          {tr("host")}
        </Badge>
      ),
    });
  items.push({ key: "use", node: <ServerUseBadge use={server.use} /> });
  items.push({
    key: "access",
    node: (
      <Badge variant="muted" title={t("card.accessTitle")}>
        {server.accessLabel}
      </Badge>
    ),
  });
  if (!agentUrgent) items.push(agent);
  return [...items.filter((i) => i.urgent), ...items.filter((i) => !i.urgent)];
}

interface Note {
  text: string;
  error: boolean;
}

/** One line under the badges: the most pressing note, else when the server was last heard from. */
function StatusLine({
  server,
  notes,
}: {
  server: ServerCardData;
  notes: Note[];
}) {
  const t = useTranslations("servers");
  const f = useFormats();
  const { health } = useServerHealth();
  const h = health(server.id) ?? server.health;
  const note = notes.find((n) => n.error) ?? notes[0];
  if (note)
    return (
      <p
        title={notes.map((n) => n.text).join("\n")}
        className={cn(
          "pointer-events-auto truncate text-xs",
          note.error ? "text-destructive" : "text-[var(--warning)]",
        )}
      >
        {note.text}
      </p>
    );
  const line =
    h.status === "provisioning"
      ? t("card.notInstalled")
      : h.status === "offline" && h.lastReachedAt
        ? t("card.lastAnswered", { ago: f.timeAgo(h.lastReachedAt) })
        : h.checkedAt
          ? t("health.checked", { ago: f.timeAgo(h.checkedAt) })
          : t("card.notChecked");
  return (
    <p
      className="truncate text-xs text-muted-foreground"
      suppressHydrationWarning
    >
      {line}
    </p>
  );
}

export function ServerCard({
  server,
  view = "grid",
  dragHandle,
  dragActive = false,
}: {
  server: ServerCardData;
  view?: ListView;
  dragHandle?: React.ReactNode;
  dragActive?: boolean;
}) {
  const t = useTranslations("servers.card");
  const href = `/settings/servers/${server.id}`;

  const actions = (
    <div className="pointer-events-auto relative z-10 flex items-center gap-1">
      <ServerStatus server={server} />
      {dragHandle && <span className={HOVER_REVEAL}>{dragHandle}</span>}
      <ServerMenu server={server} />
    </div>
  );

  const overlayLink = (
    <Link
      href={href}
      aria-label={t("manage", { name: server.name })}
      tabIndex={dragActive ? -1 : undefined}
      aria-hidden={dragActive || undefined}
      className={cn(
        "absolute inset-0 z-0 rounded-xl",
        dragActive ? "pointer-events-none cursor-default" : "cursor-pointer",
      )}
    />
  );

  const tile = (
    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
      {server.isDeploHost ? (
        <BrandMark size={18} className="text-current" />
      ) : (
        <ServerIcon className="size-4.5" />
      )}
    </div>
  );

  const identity = (
    <div className="min-w-0 flex-1">
      <span className="flex items-center gap-1.5 font-medium">
        <span className="truncate">{server.name}</span>
        {[server.diskWarning, server.usersWarning].map(
          (warning) =>
            warning && (
              <SimpleTooltip key={warning} content={warning}>
                <TriangleAlert
                  className="pointer-events-auto relative z-10 size-3.5 shrink-0 text-[var(--warning)]"
                  aria-label={warning}
                />
              </SimpleTooltip>
            ),
        )}
      </span>
      <p className="mt-1 truncate text-xs text-muted-foreground">
        {server.ip ? (
          <span className="font-mono">{server.ip}</span>
        ) : server.connectedFrom ? (
          t.rich("connectedFrom", {
            address: server.connectedFrom,
            mono: (c) => <span className="font-mono">{c}</span>,
          })
        ) : null}
      </p>
    </div>
  );

  const notes = (
    [
      server.uninstallPending && {
        text: t("removing"),
        error: false,
      },
      server.uninstallError && {
        text: t("removeFailed", { error: server.uninstallError }),
        error: true,
      },
    ] as (Note | false | null | undefined | "")[]
  ).filter((n): n is Note => Boolean(n));
  const badges = useServerBadgeItems(server);
  const lines = useSlots("server.line", server.id).map((s) => ({
    key: s.installationId,
    node: <SlotBadge badge={s.badge} />,
  }));

  const card =
    view === "list" ? (
      <Card className="group relative flex items-center gap-4 p-4 transition-colors hover:border-foreground/20">
        {overlayLink}
        <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-center gap-4">
          {tile}
          {identity}
          <OneRow
            items={[...badges, ...lines]}
            className="hidden flex-1 lg:flex [&>*]:pointer-events-auto"
          />
        </div>
        {actions}
      </Card>
    ) : (
      <Card className="group relative flex flex-col gap-4 p-5 transition-colors hover:border-foreground/20">
        {overlayLink}
        <div className="pointer-events-none relative z-[1] flex flex-1 flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {tile}
              {identity}
            </div>
            {actions}
          </div>
          <div className="space-y-2 rounded-xl border border-border bg-surface p-3">
            <OneRow items={badges} className="[&>*]:pointer-events-auto" />
            <StatusLine server={server} notes={notes} />
            <SlotLines slot="server.line" id={server.id} max={2} />
          </div>
        </div>
      </Card>
    );

  return card;
}

/** One server card while the Servers page loads, on the card's own frame. */
export function ServerCardSkeleton() {
  const t = useTranslations("servers.teamAccess");
  return (
    <Card className="group relative flex flex-col gap-4 p-5">
      <div className="flex flex-1 flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Bone box className="shrink-0">
              <div className="size-9" />
            </Bone>
            <div className="min-w-0 flex-1">
              <span className="block truncate font-medium">
                <Bone>server-name</Bone>
              </span>
              <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                <Bone>203.0.113.10</Bone>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {/* An online server's health is a dot; Checking or Offline is a badge. */}
            <Bone box className="rounded-full">
              <span className="size-3" />
            </Bone>
            <Button variant="ghost" size="icon-sm" disabled aria-hidden>
              <MoreHorizontal className="size-4" />
            </Button>
          </div>
        </div>
        <div className="space-y-2 rounded-xl border border-border bg-surface p-3">
          <div className="flex items-center gap-1.5">
            <Bone box>
              <ServerUseBadge use="everything" />
            </Bone>
            <Bone box>
              <Badge variant="muted">{t("allTeams")}</Badge>
            </Bone>
            <Bone box>
              <AgentVersionBadge
                version={AGENT_VERSION}
                expected={AGENT_VERSION}
                reach="usable"
              />
            </Bone>
          </div>
          <p className="text-xs">
            <Bone>Checked 1 min ago</Bone>
          </p>
        </div>
      </div>
    </Card>
  );
}
