"use client";

import { type FleetSummary } from "@/components/settings/updates/fleet-agents";
import { DEPLO_VERSION } from "@/lib/version";
import { DeploUpdatesTab } from "./deplo-updates-tab";

const NO_FLEET: FleetSummary = {
  expected: "",
  minimum: "",
  total: 0,
  behind: [],
  updating: false,
  pausedBy: null,
};

/** The page itself while the server renders it: what this tab last saw, and nothing to click yet. */
export function UpdatesLoading() {
  return (
    <div inert aria-busy>
      <DeploUpdatesTab
        active={false}
        version={DEPLO_VERSION}
        fleet={NO_FLEET}
        saved={null}
        onOpenGeneral={() => {}}
      />
    </div>
  );
}
