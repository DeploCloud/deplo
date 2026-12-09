"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StepShell } from "../step-shell";
import { useSourceCopy, type SourceKind } from "../sources";
import type { PlanServer } from "../types";
import { MachineRow } from "./machine-row";
import type { PendingMachine } from "./machine-state";
import { useMachineInstall } from "./use-machine-install";

const SETTLE_MS = 2000;

export function InstallStep({
  kind,
  sourceUrl,
  machines,
  canAddServers,
  pending,
  setPending,
  attempted,
  onResolved,
  onDone,
  onBack,
}: {
  kind: SourceKind | null;
  sourceUrl: string;
  machines: PlanServer[];
  canAddServers: boolean;
  pending: Record<string, PendingMachine>;
  setPending: React.Dispatch<
    React.SetStateAction<Record<string, PendingMachine>>
  >;
  attempted: React.RefObject<Set<string>>;
  onResolved: (
    sourceId: string,
    serverId: string,
    serverName: string,
    address?: string,
  ) => void;
  onDone: () => void;
  onBack?: () => void;
}) {
  const t = useTranslations("migrations.install");
  const tc = useTranslations("common");
  const mention = useSourceCopy(kind).mention;
  const install = useMachineInstall({
    kind,
    sourceUrl,
    machines,
    canAddServers,
    pending,
    setPending,
    attempted,
    onResolved,
  });
  const { settled } = install;

  const settledOnMount = React.useRef(settled);
  React.useEffect(() => {
    if (!settled || settledOnMount.current) return;
    const timer = setTimeout(onDone, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settled, onDone]);

  if (machines.length === 0)
    return (
      <StepShell
        hero
        title={t("nothingTitle")}
        lead={t("nothingLead", { panel: mention })}
      >
        <div className={cn("flex", onBack ? "justify-between" : "justify-end")}>
          {onBack && (
            <Button variant="outline" onClick={onBack}>
              {tc("back")}
            </Button>
          )}
          <Button onClick={onDone}>{tc("continue")}</Button>
        </div>
      </StepShell>
    );

  return (
    <StepShell
      hero
      title={settled ? t("settledTitle") : t("title")}
      lead={settled ? t("settledLead") : t("lead")}
    >
      <div className="divide-y divide-border/60 rounded-lg border border-border bg-background">
        {machines.map((m) => (
          <MachineRow
            key={m.sourceId || "own"}
            m={m}
            canAddServers={canAddServers}
            install={install}
          />
        ))}
      </div>

      {settled && (
        <div className={cn("flex", onBack ? "justify-between" : "justify-end")}>
          {onBack && (
            <Button variant="outline" onClick={onBack}>
              {tc("back")}
            </Button>
          )}
          <Button onClick={onDone}>{tc("continue")}</Button>
        </div>
      )}
    </StepShell>
  );
}
