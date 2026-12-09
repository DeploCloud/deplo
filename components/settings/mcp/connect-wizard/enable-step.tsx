"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { StepShell } from "./step-shell";

export function EnableStep({
  teamName,
  canManageTeam,
  pending,
  onTurnOn,
}: {
  teamName: string;
  canManageTeam: boolean;
  pending: boolean;
  onTurnOn: () => void;
}) {
  const t = useTranslations("mcp.enable");
  return (
    <StepShell
      title={t("title", { team: teamName })}
      lead={t("lead")}
      action={
        canManageTeam ? (
          <Button onClick={onTurnOn} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            {t("turnOn")}
          </Button>
        ) : null
      }
    >
      {!canManageTeam && (
        <p className="text-sm text-muted-foreground">{t("askAdmin")}</p>
      )}
    </StepShell>
  );
}
