"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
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
import { BrandMark } from "@/components/brand/brand-logo";
import { DocsLink } from "@/components/ui/docs-link";
import { gqlAction } from "@/lib/graphql-client";
import { tookDespiteRestart } from "@/lib/http/proxy-restart";
import { probeServerReachable } from "@/lib/server-connection";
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

type ActionWords = ReturnType<typeof useTranslations<"servers.actions">>;

const RESTARTS: Record<Restart, { mutation: string }> = {
  workloads: {
    mutation: `mutation RestartServerWorkloads($id: ID!) {
      restartServerWorkloads(id: $id) { restarted skipped failures { kind name error } }
    }`,
  },
  traefik: {
    mutation: `mutation RestartServerTraefik($id: ID!) { restartServerTraefik(id: $id) }`,
  },
  panel: {
    mutation: `mutation RestartDeploPanel($id: ID!) { restartDeploPanel(id: $id) }`,
  },
};

const RESTART_LABEL = {
  workloads: "restartAll",
  traefik: "restartRouting",
  panel: "restartPanel",
} as const;

/** Check readiness, and everything done TO the server in one menu. */
export function ServerActions({ server }: { server: ServerSummary }) {
  const t = useTranslations("servers.actions");
  const tm = useTranslations("servers.menu");
  const tc = useTranslations("common");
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
      const took =
        res.ok ||
        (kind === "traefik" &&
          (await tookDespiteRestart(res, probeServerReachable)));
      if (!took) {
        toast.error(res.error);
        return;
      }
      setConfirmOpen(false);
      const report = res.ok ? res.data?.restartServerWorkloads : null;
      if (kind === "traefik") toast.success(t("routingRestarted"));
      else if (kind === "panel") toast.success(t("panelRestarting"));
      else if (report) toastReport(t, report);
      router.refresh();
    });
  }

  function cleanUp() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation RunDockerCleanupNow($serverId: ID!) {
          runCleanupNow(serverId: $serverId) { id }
        }`,
        { serverId: server.id },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(t("cleanupStarted", { name: server.name }));
    });
  }

  return (
    <>
      <Button variant="outline" onClick={() => setReadiness(true)}>
        <ListChecks className="size-4" />
        <span className="max-sm:sr-only">{t("checkReadiness")}</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label={t("menuLabel")}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={rename.start}>
            <Pencil className="size-4" />
            {t("rename")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => checkOne(server.id)}
            disabled={isChecking(server.id)}
          >
            <RefreshCw className="size-4" />
            {tm("checkStatus")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => ask("workloads")}
            disabled={pending}
          >
            <RotateCcw className="size-4" />
            {t("restartWorkloads")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => ask("traefik")} disabled={pending}>
            <Route className="size-4" />
            {t("restartRouting")}
          </DropdownMenuItem>
          {server.isDeploHost && (
            <DropdownMenuItem onSelect={() => ask("panel")} disabled={pending}>
              <BrandMark size={16} className="text-current" />
              {t("restartPanel")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={cleanUp} disabled={pending}>
            <Brush className="size-4" />
            {t("freeDisk")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={install.reissue}
            disabled={install.pending}
          >
            <KeyRound className="size-4" />
            {server.provisioning ? t("showInstall") : t("reinstall")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setRemoving(true)}
            disabled={server.isDeploHost}
          >
            <Trash2 className="size-4" />
            {t("remove")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmTitle(t, confirm, server.name)}</DialogTitle>
            <DialogDescription>
              {confirm === "workloads" ? (
                <>
                  {t.rich("confirm.workloads", {
                    strong: (c) => <strong>{c}</strong>,
                  })}{" "}
                  <DocsLink topic="servers.maintenance" />
                </>
              ) : confirm === "traefik" ? (
                t.rich("confirm.traefik", {
                  strong: (c) => <strong>{c}</strong>,
                })
              ) : (
                t.rich("confirm.panel", {
                  strong: (c) => <strong>{c}</strong>,
                })
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={pending}
            >
              {tc("cancel")}
            </Button>
            <Button onClick={() => restart(confirm)} disabled={pending}>
              {pending ? t("restarting") : t(RESTART_LABEL[confirm])}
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

function confirmTitle(t: ActionWords, kind: Restart, name: string) {
  if (kind === "panel") return t("confirm.panelTitle");
  if (kind === "traefik") return t("confirm.traefikTitle", { name });
  return t("confirm.workloadsTitle", { name });
}

function toastReport(t: ActionWords, report: RestartReport) {
  if (report.failures.length > 0)
    toast.warning(
      t("report.failed", {
        restarted: report.restarted,
        failed: report.failures.length,
        list: report.failures.map((f) => `${f.name} (${f.error})`).join(", "),
      }),
    );
  else if (report.restarted === 0)
    toast.info(
      report.skipped > 0
        ? t("report.nothingSkipped", { skipped: report.skipped })
        : t("report.nothingRunning"),
    );
  else
    toast.success(
      t("report.restarted", {
        count: report.restarted,
        skipped: report.skipped,
      }),
    );
}
