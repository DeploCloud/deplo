"use client";

import { ShieldAlert, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";

import Link from "@/components/ui/link";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  useRunningUpdate,
  useUpstreamUpdate,
  type RunningUpdate,
} from "./update-state";
import { Spinner } from "@/components/ui/spinner";

const UPDATES = "/settings/platform?tab=updates";

export function UpdateChip() {
  const t = useTranslations("shell.update");
  const update = useUpstreamUpdate();
  const { running } = useRunningUpdate();
  if (running && !running.stalled)
    return running.mine ? <RunningChip running={running} /> : null;
  if (!update) return null;
  const fix = update.securityFix;
  const label = fix
    ? t("fixes", { product: "Deplo", version: fix })
    : t("available", { product: "Deplo", version: update.target ?? "" });
  const Icon = fix ? ShieldAlert : Sparkles;
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <Badge
          variant={fix ? "destructive" : "success"}
          asChild
          className="h-7 gap-1.5"
        >
          <Link href={UPDATES} aria-label={label}>
            <Icon className="size-3.5" />
            <span className="hidden sm:inline">
              {fix ? t("securityFix") : update.target}
            </span>
          </Link>
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {t("youHave", { label, current: update.current })}
      </TooltipContent>
    </Tooltip>
  );
}

// Only for the admin who clicked Update; it goes away once the update ends.
function RunningChip({ running }: { running: RunningUpdate }) {
  const t = useTranslations("shell.update");
  const label = running.commit
    ? t("buildingCommit", { commit: running.commit })
    : t("updatingTo", { version: running.version });
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <Badge variant="info" asChild className="h-7 gap-1.5">
          <Link href={UPDATES} aria-label={label}>
            <Spinner className="size-3.5" />
            <span className="hidden sm:inline">{label}</span>
          </Link>
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {t("restarting", { product: "Deplo" })}
      </TooltipContent>
    </Tooltip>
  );
}
