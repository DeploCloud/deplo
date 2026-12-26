"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { TriangleAlert } from "lucide-react";
import { useTranslations, type createTranslator } from "next-intl";

import { Button } from "@/components/ui/button";
import { usePoll } from "@/components/shared/use-poll";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { gqlAction } from "@/lib/graphql-client";
import type { AgentUpdateDTO } from "@/lib/data/servers/agent-update-state";
import { updateReaches, type AgentReach } from "@/lib/version";
import { AgentUpdateStatus } from "@/components/servers/agent-update-status";
import type { Messages } from "@/lib/i18n/catalog";
import { Spinner } from "@/components/ui/spinner";

export interface FleetSummary {
  expected: string;
  minimum: string;
  total: number;
  behind: {
    id: string;
    name: string;
    version: string | null;
    reach: AgentReach;
    update: AgentUpdateDTO | null;
  }[];
  updating: boolean;
  pausedBy: string | null;
}

const FLEET_QUERY = /* GraphQL */ `
  query FleetAgents {
    fleetAgents {
      expected
      minimum
      total
      updating
      pausedBy
      behind {
        id
        name
        version
        reach
        update {
          running
          failed
          gaveUp
          attempts
          failure
          lastError
          firstFailedAt
          nextRetryAt
        }
      }
    }
  }
`;

const POLL_MS = 10_000;
const POLL_TRIES = 30;

export function useFleetAgents(seed: FleetSummary): {
  fleet: FleetSummary;
  refresh: () => void;
} {
  const [fleet, setFleet] = React.useState(seed);
  const [tries, setTries] = React.useState(0);
  const read = React.useCallback(async (signal?: AbortSignal) => {
    const res = await gqlAction<{ fleetAgents: FleetSummary }, FleetSummary>(
      FLEET_QUERY,
      undefined,
      (d) => d.fleetAgents,
      { signal },
    );
    if (!res.ok || !res.data) return null;
    setFleet(res.data);
    if (!res.data.updating) setTries(0);
    return res.data;
  }, []);

  usePoll(
    async (signal) => {
      if ((await read(signal))?.updating !== false) setTries((n) => n + 1);
    },
    POLL_MS,
    { enabled: fleet.updating && tries < POLL_TRIES, immediate: false },
  );

  // Asked for after a retry: watching starts over, even once the tries ran out.
  const refresh = React.useCallback(() => {
    setTries(0);
    void read();
  }, [read]);
  return { fleet, refresh };
}

// The servers still short of the pinned agent; nothing when the whole fleet is on it.
export function FleetBehind({
  fleet,
  onSettled,
}: {
  fleet: FleetSummary;
  onSettled: () => void;
}) {
  const t = useTranslations("platform.fleet");
  if (fleet.behind.length === 0 && !fleet.pausedBy) return null;
  return (
    <div className="space-y-2">
      {fleet.pausedBy && (
        <p className="flex items-start gap-1.5 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
          <span>{t("paused", { name: fleet.pausedBy })}</span>
        </p>
      )}
      {fleet.behind.slice(0, BEHIND_SHOWN).map((server) => (
        <BehindLine key={server.id} server={server} onSettled={onSettled} />
      ))}
      {fleet.behind.length > BEHIND_SHOWN && (
        <BehindDialog fleet={fleet} onSettled={onSettled} />
      )}
    </div>
  );
}

const BEHIND_SHOWN = 3;

/** What Deplo does about the servers behind: an update only reaches one that has linked (ADR-0041). */
export function behindDescription(
  t: ReturnType<typeof createTranslator<Messages, "platform.fleet">>,
  behind: { reach: AgentReach }[],
): string {
  const product = "Deplo";
  const reached = behind.filter((s) => updateReaches(s.reach)).length;
  if (reached === behind.length) return t("behindAll", { product });
  if (reached > 0) return t("behindSome", { product });
  return t("behindNone", { product });
}

function BehindDialog({
  fleet,
  onSettled,
}: {
  fleet: FleetSummary;
  onSettled: () => void;
}) {
  const t = useTranslations("platform.fleet");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="link" size="sm" className="h-auto p-0">
          {t("readMore")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("behindTitle", {
              count: fleet.behind.length,
              version: fleet.expected,
            })}
          </DialogTitle>
          <DialogDescription>
            {behindDescription(t, fleet.behind)}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-80 space-y-2 overflow-y-auto">
          {fleet.behind.map((server) => (
            <BehindLine key={server.id} server={server} onSettled={onSettled} />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function BehindLine({
  server,
  onSettled,
}: {
  server: FleetSummary["behind"][number];
  onSettled: () => void;
}) {
  const t = useTranslations("platform.fleet");
  // A spinner only where Deplo is at work: nothing it does reaches one that cannot link, or has not yet.
  const stalled =
    Boolean(server.update?.failed) || !updateReaches(server.reach);
  return (
    <div className="space-y-1">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {stalled ? (
          <TriangleAlert className="size-4 text-[var(--warning)]" />
        ) : (
          <Spinner className="size-4" />
        )}
        <span className="font-medium">{server.name}</span>
        <span className="text-muted-foreground">
          {server.version
            ? t("isOn", { version: server.version })
            : t("noVersion")}
        </span>
        <Link
          href={`/settings/servers/${server.id}`}
          className="text-foreground underline underline-offset-4"
        >
          {t("manage")}
        </Link>
      </p>
      <div className="pl-6 empty:hidden">
        <AgentUpdateStatus
          serverId={server.id}
          reach={server.reach}
          update={server.update}
          onSettled={onSettled}
        />
      </div>
    </div>
  );
}
