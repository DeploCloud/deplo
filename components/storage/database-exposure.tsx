"use client";

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import {
  isValidExposePort,
  MIN_USER_PORT,
  MAX_PORT,
} from "@/lib/databases/ports";
import type { DatabaseDTO } from "@/lib/data/databases/rows";

export function useDatabaseExposure(db: DatabaseDTO) {
  const [pending, startTransition] = React.useTransition();
  const [generating, setGenerating] = React.useState(false);
  const draft = useSavedDraft(
    {
      exposed: db.exposedPublicly,
      port: db.exposedPort ? String(db.exposedPort) : "",
    },
    {
      anchor: "db-exposure",
      problem: (d) =>
        d.exposed && !isValidExposePort(Number.parseInt(d.port, 10))
          ? `Pick a port between ${MIN_USER_PORT} and ${MAX_PORT}, or click Generate.`
          : null,
      save: (d) =>
        gqlAction(
          `mutation($id: String!, $input: UpdateDatabaseInput!) {
          updateDatabase(id: $id, input: $input) { id }
        }`,
          {
            id: db.id,
            input: {
              exposedPublicly: d.exposed,
              exposedPort: d.exposed ? Number.parseInt(d.port, 10) : null,
            },
          },
        ),
    },
  );
  const { exposed, port } = draft.value;
  const setExposed = (v: boolean) => draft.set((d) => ({ ...d, exposed: v }));
  const setPort = (v: string) => draft.set((d) => ({ ...d, port: v }));
  const parsedPort = Number.parseInt(port, 10);
  const portValid = isValidExposePort(parsedPort);

  function generate(serverId?: string) {
    setGenerating(true);
    startTransition(async () => {
      const res = await gqlAction<{ generateAvailableDbPort: number }, number>(
        `mutation($serverId: ID) { generateAvailableDbPort(serverId: $serverId) }`,
        { serverId: serverId ?? db.serverId },
        (d) => d.generateAvailableDbPort,
      );
      setGenerating(false);
      if (res.ok) setPort(String(res.data));
      else toast.error(res.error);
    });
  }

  return {
    exposed,
    setExposed,
    port,
    setPort,
    parsedPort,
    portValid,
    dirty: draft.dirty,
    pending,
    generating,
    generate,
  };
}

export type DatabaseExposure = ReturnType<typeof useDatabaseExposure>;

export function ExposureSwitch({
  checked,
  onCheckedChange,
  canExposePorts,
  canConfigure,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  canExposePorts: boolean;
  canConfigure: boolean;
}) {
  const refusal = !canConfigure
    ? "You don't have permission to change this database"
    : !canExposePorts
      ? "You don't have permission to publish ports"
      : null;

  if (!refusal)
    return <Switch checked={checked} onCheckedChange={onCheckedChange} />;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>
          <Switch checked={checked} disabled />
        </span>
      </TooltipTrigger>
      <TooltipContent>{refusal}</TooltipContent>
    </Tooltip>
  );
}

export function ExposurePortRow({
  exposure,
  canExposePorts,
  canConfigure,
  serverId,
}: {
  exposure: DatabaseExposure;
  canExposePorts: boolean;
  canConfigure: boolean;
  serverId?: string;
}) {
  const locked = !canConfigure || !canExposePorts;
  return (
    <div className="space-y-1.5">
      <FieldLabel
        htmlFor="db-port"
        info={
          <>
            Port clients connect to. Use a free unprivileged port (
            {MIN_USER_PORT}-{MAX_PORT}), or click Generate.
          </>
        }
        docs="databases.hostPort"
      >
        Host port
      </FieldLabel>
      <div className="flex gap-2">
        <Input
          id="db-port"
          inputMode="numeric"
          value={exposure.port}
          onChange={(e) =>
            exposure.setPort(e.target.value.replace(/[^0-9]/g, ""))
          }
          placeholder="e.g. 25432"
          aria-invalid={exposure.port !== "" && !exposure.portValid}
          disabled={locked}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => exposure.generate(serverId)}
          disabled={exposure.generating || exposure.pending || locked}
        >
          {exposure.generating ? "Finding" : "Generate"}
        </Button>
      </div>
    </div>
  );
}
