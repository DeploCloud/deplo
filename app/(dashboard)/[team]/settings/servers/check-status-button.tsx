"use client";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { useServerHealth } from "./server-health-provider";

export function RefreshFleetButton() {
  const { checkAll, sweeping } = useServerHealth();

  return (
    <SimpleTooltip content="Re-check every server">
      <Button
        variant="outline"
        size="sm"
        onClick={checkAll}
        disabled={sweeping}
      >
        <RefreshCw className={sweeping ? "size-4 animate-spin" : "size-4"} />
        <RefreshLabel sweeping={sweeping} />
      </Button>
    </SimpleTooltip>
  );
}

// Both words share one cell, so the header does not reflow when a sweep starts or ends.
export function RefreshLabel({ sweeping }: { sweeping: boolean }) {
  return (
    <span className="grid justify-items-center">
      <span className={cn("col-start-1 row-start-1", sweeping && "invisible")}>
        Refresh
      </span>
      <span className={cn("col-start-1 row-start-1", !sweeping && "invisible")}>
        Refreshing
      </span>
    </span>
  );
}
