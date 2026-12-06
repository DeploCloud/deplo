import { RefreshCw, Plus } from "lucide-react";

import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { RefreshLabel } from "./check-status-button";

// The parts of the Servers page its loading state draws too.
export function ServersHeader({ actions }: { actions: React.ReactNode }) {
  return (
    <PageHeader
      docs="servers.overview"
      title={
        <span className="flex items-center gap-2">
          Servers
          <InfoTip
            content={
              <>
                The machine running Deplo is already here. To add another Linux
                server, <strong>Add server</strong> gives you one command to run
                on it once; the server then connects to Deplo on its own, and
                Deplo never needs SSH access to it.
              </>
            }
          />
        </span>
      }
      description="The servers your apps and databases run on."
      actions={actions}
    />
  );
}

export function ServersHeaderActionsSkeleton() {
  return (
    <>
      {/* The page re-checks every server as it opens, so it starts on Refreshing. */}
      <Button variant="outline" size="sm" disabled>
        <RefreshCw className="size-4 animate-spin" />
        <RefreshLabel sweeping />
      </Button>
      <Button size="sm" disabled>
        <Plus className="size-4" />
        Add
      </Button>
    </>
  );
}
