"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { StepShell } from "./step-shell";
import { Spinner } from "@/components/ui/spinner";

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
            {pending && <Spinner className="size-4" />}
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
