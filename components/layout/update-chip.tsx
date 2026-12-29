"use client";

import * as React from "react";
import { CircleFadingArrowUp, ShieldAlert, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import Link from "@/components/ui/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  UpdateDeploConfirm,
  type UpdateOffer,
} from "@/components/settings/updates/update-deplo-confirm";
import { gqlAction } from "@/lib/graphql-client";
import {
  useRunningUpdate,
  useUpstreamUpdate,
  type RunningUpdate,
  type UpstreamUpdate,
} from "./update-state";
import { Spinner } from "@/components/ui/spinner";

const UPDATES = "/settings/platform?tab=updates";

const OFFER_QUERY = /* GraphQL */ `
  query UpdateChipOffer {
    updateInfo {
      updateAvailable
      next
      dev {
        sha
        blocked
      }
      strandedServers {
        id
        name
        version
      }
      strandedExtensions {
        id
        name
        needs
        version
      }
    }
    fleetAgents {
      total
    }
  }
`;

type Offer = { offer: UpdateOffer; fleetTotal: number };

export function UpdateChip() {
  const update = useUpstreamUpdate();
  const { running } = useRunningUpdate();
  const [offer, setOffer] = React.useState<Offer | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const busy = running !== null && !running.stalled;
  return (
    <>
      {busy
        ? running.mine && <RunningChip running={running} />
        : update && (
            <AvailableChip
              update={update}
              onUpdate={(o) => {
                setOffer(o);
                setConfirming(true);
              }}
            />
          )}
      {/* Outside the chip: confirming swaps it for the running one, and the dialog closes on its own. */}
      {offer && (
        <UpdateDeploConfirm
          {...offer}
          open={confirming}
          onOpenChange={setConfirming}
        />
      )}
    </>
  );
}

function AvailableChip({
  update,
  onUpdate,
}: {
  update: UpstreamUpdate;
  onUpdate: (offer: Offer) => void;
}) {
  const t = useTranslations("shell.update");
  const tu = useTranslations("platform.updates");
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const fix = update.securityFix;
  const label = fix
    ? t("fixes", { product: "Deplo", version: fix })
    : t("available", { product: "Deplo", version: update.target ?? "" });
  const Icon = fix ? ShieldAlert : Sparkles;

  // Read fresh: the server count and the offline servers belong in the confirmation.
  async function startUpdate() {
    setLoading(true);
    const res = await gqlAction<{
      updateInfo: UpdateOffer | null;
      fleetAgents: { total: number };
    }>(OFFER_QUERY);
    setLoading(false);
    if (!res.ok) return toast.error(res.error);
    if (!res.data?.updateInfo) return;
    setOpen(false);
    onUpdate({
      offer: res.data.updateInfo,
      fleetTotal: res.data.fleetAgents.total,
    });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Badge
          variant={fix ? "destructive" : "success"}
          asChild
          className="h-7 gap-1.5"
        >
          <button type="button" aria-label={label}>
            <Icon className="size-3.5" />
            <span className="hidden sm:inline">
              {fix ? t("securityFix") : update.target}
            </span>
          </button>
        </Badge>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="px-4 py-3">
          <p className="text-sm font-medium text-balance">{label}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {tu("hero.youreOn", { version: `v${update.current}` })}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-2">
          <Button asChild size="sm" variant="ghost">
            <Link href={UPDATES} onClick={() => setOpen(false)}>
              {tu("whatChanged")}
            </Link>
          </Button>
          {update.target && (
            <Button size="sm" onClick={startUpdate} disabled={loading}>
              {loading ? (
                <Spinner className="size-4" />
              ) : (
                <CircleFadingArrowUp className="size-4" />
              )}
              {tu("update")}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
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
