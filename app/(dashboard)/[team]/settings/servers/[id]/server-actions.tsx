"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  Brush,
  KeyRound,
  ListChecks,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  RotateCcw,
  Route,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DeploMark } from "@/components/logo";
import { DocsLink } from "@/components/ui/docs-link";
import { gqlAction } from "@/lib/graphql-client";
import { ServerReadinessDialog } from "@/components/servers/server-readiness-dialog";
import { useServerHealth } from "../server-health-provider";
import { useInstallCommand } from "./install-command";
import { useServerRename } from "./server-title";
import { RemoveServerFlow } from "./remove-server";
import type { ServerSummary } from "./server-detail-tabs";

type Restart = "workloads" | "traefik" | "panel";

type RestartReport = {
  restarted: number;
  skipped: number;
  failures: Array<{ kind: string; name: string; error: string | null }>;
};

const RESTARTS: Record<
  Restart,
  { label: string; mutation: string; done: string }
> = {
  workloads: {
    label: "Restart all",
    mutation: `mutation RestartServerWorkloads($id: String!) {
      restartServerWorkloads(id: $id) { restarted skipped failures { kind name error } }
    }`,
    done: "",
  },
  traefik: {
    label: "Restart routing",
    mutation: `mutation RestartServerTraefik($id: String!) { restartServerTraefik(id: $id) }`,
    done: "Routing restarted",
  },
  panel: {
    label: "Restart Deplo",
    mutation: `mutation RestartDeploPanel($id: String!) { restartDeploPanel(id: $id) }`,
    done: "Deplo is restarting - this page will be briefly unavailable",
  },
};

/** Check readiness, and everything done TO the server in one menu. */
export function ServerActions({ server }: { server: ServerSummary }) {
  const router = useRouter();
  const { checkOne, isChecking } = useServerHealth();
  const [pending, startTransition] = React.useTransition();
  const [readiness, setReadiness] = React.useState(false);
  // The kind outlives `open`, so the dialog keeps its words while it closes.
  const [confirm, setConfirm] = React.useState<Restart>("workloads");
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const ask = (kind: Restart) => {
    setConfirm(kind);
    setConfirmOpen(true);
  };
  const [removing, setRemoving] = React.useState(false);
  const install = useInstallCommand(server);
  const rename = useServerRename();

  function restart(kind: Restart) {
    startTransition(async () => {
      const res = await gqlAction<{ restartServerWorkloads?: RestartReport }>(
        RESTARTS[kind].mutation,
        { id: server.id },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setConfirmOpen(false);
      const report = res.data?.restartServerWorkloads;
      if (kind !== "workloads") toast.success(RESTARTS[kind].done);
      else if (report) toastReport(report);
      router.refresh();
    });
  }

  function cleanUp() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation RunDockerCleanupNow($serverId: String!) {
          runDockerCleanupNow(serverId: $serverId) { id }
        }`,
        { serverId: server.id },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `Cleaning up ${server.name} in the background. Activity shows what it freed.`,
      );
    });
  }

  return (
    <>
      <Button variant="outline" onClick={() => setReadiness(true)}>
        <ListChecks className="size-4" />
        <span className="max-sm:sr-only">Check readiness</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label="Server actions">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={rename.start}>
            <Pencil className="size-4" />
            Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => checkOne(server.id)}
            disabled={isChecking(server.id)}
          >
            <RefreshCw className="size-4" />
            Check status
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => ask("workloads")}
            disabled={pending}
          >
            <RotateCcw className="size-4" />
            Restart apps and databases
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => ask("traefik")} disabled={pending}>
            <Route className="size-4" />
            Restart routing
          </DropdownMenuItem>
          {server.isDeploHost && (
            <DropdownMenuItem onSelect={() => ask("panel")} disabled={pending}>
              <DeploMark size={16} className="text-current" />
              Restart Deplo
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={cleanUp} disabled={pending}>
            <Brush className="size-4" />
            Free up disk space
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={install.reissue}
            disabled={install.pending}
          >
            <KeyRound className="size-4" />
            {server.provisioning
              ? "Show install command"
              : "Reinstall server agent"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setRemoving(true)}
            disabled={server.isDeploHost}
          >
            <Trash2 className="size-4" />
            Remove server
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmTitle(confirm, server.name)}</DialogTitle>
            <DialogDescription>
              {confirm === "workloads" ? (
                <>
                  Every app and database on this server is stopped and started
                  again, one at a time.{" "}
                  <strong>Each is briefly unreachable.</strong>{" "}
                  <DocsLink topic="servers.maintenance" />
                </>
              ) : confirm === "traefik" ? (
                <>
                  <strong>Every site on this server is unreachable</strong> for
                  the few seconds Traefik takes to come back. The containers
                  keep running.
                </>
              ) : (
                <>
                  This dashboard goes away for a few seconds and comes back on
                  its own.{" "}
                  <strong>Your apps and databases keep serving traffic.</strong>
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button onClick={() => restart(confirm)} disabled={pending}>
              {pending ? "Restarting" : RESTARTS[confirm].label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ServerReadinessDialog
        serverId={server.id}
        serverName={server.name}
        open={readiness}
        onOpenChange={setReadiness}
      />
      {install.dialog}
      <RemoveServerFlow
        server={server}
        open={removing}
        onOpenChange={setRemoving}
      />
    </>
  );
}

function confirmTitle(kind: Restart, name: string) {
  if (kind === "panel") return "Restart Deplo?";
  if (kind === "traefik") return `Restart routing on ${name}?`;
  return `Restart everything on ${name}?`;
}

function toastReport(report: RestartReport) {
  if (report.failures.length > 0)
    toast.warning(
      `Restarted ${report.restarted}; ${report.failures.length} failed: ` +
        report.failures.map((f) => `${f.name} (${f.error})`).join(", "),
    );
  else if (report.restarted === 0)
    toast.info(
      report.skipped > 0
        ? `Nothing to restart, ${report.skipped} left alone`
        : "Nothing is running on this server",
    );
  else
    toast.success(
      `Restarted ${report.restarted} workload${report.restarted === 1 ? "" : "s"}` +
        (report.skipped > 0 ? `, left ${report.skipped} alone` : ""),
    );
}
