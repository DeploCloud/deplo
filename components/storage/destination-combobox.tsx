"use client";

import * as React from "react";
import { AlertTriangle, Cloud, Server } from "lucide-react";
import { useTranslations } from "next-intl";

import { Combobox } from "@/components/shared/combobox";
import { StatusBadge } from "@/components/shared/status-badge";
import { probeDestinations } from "@/lib/backups/destination-probe";
import type { DestinationStatus } from "@/lib/types/backup";
import type { DestinationOption } from "@/lib/data/destinations/dto";
import { Spinner } from "@/components/ui/spinner";

interface LiveStatus {
  status: DestinationStatus;
  error: string | null;
}

export function DestinationCombobox({
  destinations,
  value,
  onChange,
  id,
  disabled,
  sameDiskServerId,
  sameDiskNoun = "app",
  canProbe = false,
}: {
  destinations: DestinationOption[];
  value: string;
  onChange: (id: string) => void;
  id?: string;
  disabled?: boolean;
  sameDiskServerId?: string | null;
  sameDiskNoun?: "app" | "database";
  canProbe?: boolean;
}) {
  const t = useTranslations("backups.destinationPicker");
  const [live, setLive] = React.useState<Record<string, LiveStatus>>({});
  const [probing, setProbing] = React.useState(false);

  const selected = destinations.find((d) => d.id === value) ?? null;
  const sameDisk =
    !!sameDiskServerId &&
    selected?.kind === "server" &&
    selected.serverId === sameDiskServerId;

  const probe = React.useCallback(() => {
    if (!canProbe) return;
    setProbing(true);
    void probeDestinations()
      .then((rows) => {
        if (!rows) return;
        setLive(
          Object.fromEntries(
            rows.map((d) => [
              d.id,
              { status: d.status, error: d.lastTestError },
            ]),
          ),
        );
      })
      .finally(() => setProbing(false));
  }, [canProbe]);

  return (
    <Combobox<DestinationOption>
      id={id}
      items={destinations}
      value={value}
      onChange={onChange}
      getKey={(d) => d.id}
      matches={(d, q) =>
        d.name.toLowerCase().includes(q) || d.where.toLowerCase().includes(q)
      }
      displayValue={(d) => d.name}
      placeholder={t("placeholder")}
      searchPlaceholder={t("search")}
      emptyLabel={(hasItems) => (hasItems ? t("noMatch") : t("empty"))}
      disabled={disabled}
      busy={probing}
      onOpen={probe}
      renderOption={(d) => {
        const status = live[d.id]?.status ?? d.status;
        const error = live[d.id]?.error ?? null;
        return (
          <>
            <span className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5">
                {d.kind === "server" ? (
                  <Server className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Cloud className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate text-sm">{d.name}</span>
              </span>
              {probing ? (
                <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <StatusBadge
                  status={status}
                  labels={{ unverified: t("notTested") }}
                />
              )}
            </span>
            <span className="block truncate font-mono text-xs text-muted-foreground">
              {d.where}
            </span>
            {status === "error" && error && !probing && (
              <span className="block truncate text-xs text-destructive">
                {error}
              </span>
            )}
          </>
        );
      }}
      footer={
        sameDisk && selected ? (
          <div className="mt-2 flex items-start gap-2 rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 p-3">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-[var(--warning)]" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xs font-medium">
                {t("sameDiskTitle", { kind: sameDiskNoun })}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("sameDiskBody", { kind: sameDiskNoun, name: selected.name })}
              </p>
            </div>
          </div>
        ) : null
      }
    />
  );
}
