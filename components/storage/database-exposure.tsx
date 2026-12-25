"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { ArrowUpRight } from "lucide-react";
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
  const t = useTranslations("databases.exposure");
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
          ? t("portProblem", { min: MIN_USER_PORT, max: MAX_PORT })
          : null,
      save: (d) =>
        gqlAction(
          `mutation($id: ID!, $input: UpdateDatabaseInput!) {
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

export type NeedsDedicatedIp = { upgradeUrl: string | null } | null;

export function ExposureSwitch({
  checked,
  onCheckedChange,
  canExposePorts,
  canConfigure,
  needsDedicatedIp,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  canExposePorts: boolean;
  canConfigure: boolean;
  needsDedicatedIp?: NeedsDedicatedIp;
}) {
  const t = useTranslations("databases.exposure");
  const tr = useTranslations("teams.resources");
  const refusal = !canConfigure
    ? t("noChangePermission")
    : !canExposePorts
      ? needsDedicatedIp
        ? t("needsDedicatedIp")
        : t("noPublishPermission")
      : null;

  if (!refusal)
    return <Switch checked={checked} onCheckedChange={onCheckedChange} />;
  const upgradeUrl = canConfigure ? needsDedicatedIp?.upgradeUrl : null;
  return (
    <div className="flex items-center gap-2">
      {upgradeUrl && (
        <Button asChild variant="outline" size="sm">
          <a href={upgradeUrl} target="_blank" rel="noopener noreferrer">
            <ArrowUpRight className="size-4" />
            {tr("upgrade")}
          </a>
        </Button>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0}>
            <Switch checked={checked} disabled />
          </span>
        </TooltipTrigger>
        <TooltipContent>{refusal}</TooltipContent>
      </Tooltip>
    </div>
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
  const t = useTranslations("databases.exposure");
  const ta = useTranslations("databases.actions");
  const ts = useTranslations("appSettings");
  const locked = !canConfigure || !canExposePorts;
  return (
    <div className="space-y-1.5">
      <FieldLabel
        htmlFor="db-port"
        info={t("hostPortInfo", { min: MIN_USER_PORT, max: MAX_PORT })}
        docs="databases.hostPort"
      >
        {t("hostPort")}
      </FieldLabel>
      <div className="flex gap-2">
        <Input
          id="db-port"
          inputMode="numeric"
          value={exposure.port}
          onChange={(e) =>
            exposure.setPort(e.target.value.replace(/[^0-9]/g, ""))
          }
          placeholder={ts("example", { value: "25432" })}
          aria-invalid={exposure.port !== "" && !exposure.portValid}
          disabled={locked}
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => exposure.generate(serverId)}
          disabled={exposure.generating || exposure.pending || locked}
        >
          {exposure.generating ? ta("finding") : ta("generate")}
        </Button>
      </div>
    </div>
  );
}
