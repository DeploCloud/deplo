"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";

import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { CommandLine } from "@/components/shared/code-block";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { gqlAction } from "@/lib/graphql-client";
import type { ServerSummary } from "./server-detail-tabs";
import { DocsLink } from "@/components/ui/docs-link";
import { ConsequenceNote } from "@/components/shared/confirm-action";
import {
  RemovalBlockerList,
  isClear,
  useRemovalBlockers,
} from "./removal-blockers";

/** The remove confirmation and, once removed, the uninstall command. */
export function RemoveServerFlow({
  server,
  open,
  onOpenChange,
}: {
  server: ServerSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [uninstall, setUninstall] = React.useState<string | null>(null);

  function remove() {
    startTransition(async () => {
      const res = await gqlAction<{
        removeServer: { uninstallCommand: string; warning: string | null };
      }>(
        `mutation RemoveServer($id: ID!) {
          removeServer(id: $id) { uninstallCommand warning }
        }`,
        { id: server.id },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (!res.data) return;
      onOpenChange(false);
      toast.success(`${server.name} removed - now clean up the host`);
      if (res.data.removeServer.warning)
        toast.warning(res.data.removeServer.warning);
      setUninstall(res.data.removeServer.uninstallCommand);
    });
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <RemoveServerBody
            server={server}
            pending={pending}
            onCancel={() => onOpenChange(false)}
            onRemove={remove}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={uninstall !== null}
        onOpenChange={(open) => {
          if (!open) {
            setUninstall(null);
            router.push("/settings/servers");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Finish the cleanup on {server.name}</DialogTitle>
            <DialogDescription>
              Deplo no longer trusts this server, but{" "}
              <strong>its server agent is still running there</strong>. Run this
              on the host, as root.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Uninstall command</Label>
            {uninstall ? <CommandLine command={uninstall} /> : null}
            <p className="mt-1 text-xs text-muted-foreground">
              Removes the server agent, its certificates, the{" "}
              <code>deplo-traefik</code> container and the Deplo network.{" "}
              <strong className="text-foreground">Your data survives</strong> -
              add <code>--purge-data</code> to delete it too, irreversibly.{" "}
              <DocsLink topic="servers.remove" />
            </p>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                setUninstall(null);
                router.push("/settings/servers");
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The last row of Settings. */
export function RemoveServerRow({ server }: { server: ServerSummary }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Card className="border-destructive-wash-strong">
      <SettingItem
        icon={Trash2}
        title="Remove server"
        description={
          server.isDeploHost
            ? "The server running Deplo cannot be removed."
            : "Deplo forgets this server. You get the command to clean up the host."
        }
        control={
          <Button
            variant="destructive"
            onClick={() => setOpen(true)}
            disabled={server.isDeploHost}
          >
            Remove server
          </Button>
        }
      />
      <RemoveServerFlow server={server} open={open} onOpenChange={setOpen} />
    </Card>
  );
}

// Mounted only while the dialog is open, so what blocks the removal is read fresh each time.
function RemoveServerBody({
  server,
  pending,
  onCancel,
  onRemove,
}: {
  server: ServerSummary;
  pending: boolean;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const { blockers, error, refresh } = useRemovalBlockers(server.id);
  const clear = blockers !== null && isClear(blockers);
  return (
    <>
      <DialogHeader>
        <DialogTitle>Remove {server.name}?</DialogTitle>
        <DialogDescription>
          {blockers && !clear ? (
            <>
              These still use it. <strong>Move or remove each one</strong>{" "}
              first. <DocsLink topic="servers.remove" />
            </>
          ) : (
            <>
              This revokes the server agent&rsquo;s trust and{" "}
              <strong>forgets the server</strong>.{" "}
              <DocsLink topic="servers.remove" />
            </>
          )}
        </DialogDescription>
      </DialogHeader>
      {!blockers ? (
        error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Checking what still runs here
          </p>
        )
      ) : clear ? (
        <div className="grid gap-3">
          {blockers.copying.length > 0 && (
            <ConsequenceNote>
              {blockers.copying.join(", ")} still{" "}
              {blockers.copying.length === 1 ? "copies its" : "copy their"} data
              off this server. Removing it now leaves that data behind.
            </ConsequenceNote>
          )}
          <ConsequenceNote>
            Nothing on the host is uninstalled: the server agent, Traefik and
            the Deplo network keep running. The command to remove them comes
            next.
          </ConsequenceNote>
        </div>
      ) : (
        <RemovalBlockerList
          serverId={server.id}
          blockers={blockers}
          refresh={refresh}
        />
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          onClick={onRemove}
          disabled={pending || !clear}
        >
          {pending ? "Removing" : "Remove server"}
        </Button>
      </DialogFooter>
    </>
  );
}
