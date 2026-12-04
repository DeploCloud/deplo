"use client";

import { Loader2, ShieldAlert, Sparkles } from "lucide-react";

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

const UPDATES = "/settings/deplo?tab=updates";

export function UpdateChip() {
  const update = useUpstreamUpdate();
  const { running } = useRunningUpdate();
  if (running && !running.stalled)
    return running.mine ? <RunningChip running={running} /> : null;
  if (!update) return null;
  const fix = update.securityFix;
  const label = fix
    ? `Deplo ${fix} fixes a security flaw`
    : `Deplo ${update.next} is available`;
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
              {fix ? "Security fix" : update.next}
            </span>
          </Link>
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label} - you have v{update.current}
      </TooltipContent>
    </Tooltip>
  );
}

// Only for the admin who clicked Update: it goes away when the new version is up.
function RunningChip({ running }: { running: RunningUpdate }) {
  const label = running.commit
    ? `Building commit ${running.commit}`
    : `Updating to v${running.version}`;
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <Badge variant="info" asChild className="h-7 gap-1.5">
          <Link href={UPDATES} aria-label={label}>
            <Loader2 className="size-3.5 animate-spin" />
            <span className="hidden sm:inline">{label}</span>
          </Link>
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        Deployed apps keep running. The dashboard is unreachable while Deplo
        restarts.
      </TooltipContent>
    </Tooltip>
  );
}
