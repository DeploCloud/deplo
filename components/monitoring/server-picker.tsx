"use client";

import * as React from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandItem,
  CommandList,
  CommandSearch,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { StatusDot } from "@/components/shared/status-badge";
import type { FleetRow } from "@/components/monitoring/fleet-list";
import type { ServerStatus } from "@/lib/types/server";
import { cn, serverLabel } from "@/lib/utils";
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { useFormats } from "@/lib/i18n/format";

export interface PickableServer {
  id: string;
  name: string;
  status: ServerStatus;
  ip: string;
  isDeploHost: boolean;
}

export function ServerPicker({
  servers,
  rows,
  selectedId,
  onSelect,
}: {
  servers: PickableServer[];
  rows: Record<string, FleetRow>;
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const t = useTranslations("monitoring");
  const ts = useTranslations("servers.toolbar");
  const f = useFormats();
  const [open, setOpen] = React.useState(false);
  const selected = servers.find((s) => s.id === selectedId);
  if (!selected) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          role="combobox"
          aria-expanded={open}
          aria-label={t("picker.label")}
          className="max-w-full gap-2"
        >
          <StatusDot status={selected.status} />
          <span className="truncate font-medium">{serverLabel(selected)}</span>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandSearch placeholder={ts("search")} />
          <CommandList className="max-h-72 p-1">
            <CommandEmpty>{t("picker.empty")}</CommandEmpty>
            {servers.map((s) => {
              const row = rows[s.id];
              const measured = Boolean(row && row.ts > 0);
              return (
                <CommandItem
                  key={s.id}
                  className="h-auto gap-2.5 py-2"
                  value={`${s.name} ${s.ip}`}
                  onSelect={() => {
                    onSelect(s.id);
                    setOpen(false);
                  }}
                >
                  <StatusDot status={s.status} />
                  <span className="flex-1 truncate">{serverLabel(s)}</span>
                  <ServerRoleHint isDeploHost={s.isDeploHost} />
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {measured
                      ? `${f.fixed(row.cpu, 0)}% · ${f.fixed(row.memPct, 0)}%`
                      : t("noData")}
                  </span>
                  <Check
                    className={cn(
                      "size-4 shrink-0",
                      s.id !== selectedId && "invisible",
                    )}
                  />
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
