"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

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
import { Spinner } from "@/components/ui/spinner";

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
  const t = useTranslations("servers.remove");
  const tc = useTranslations("common");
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
      toast.success(t("removed", { name: server.name }));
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
            <DialogTitle>{t("finishTitle", { name: server.name })}</DialogTitle>
            <DialogDescription>
              {t.rich("finishDescription", {
                strong: (c) => <strong>{c}</strong>,
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>{t("uninstallLabel")}</Label>
            {uninstall ? <CommandLine command={uninstall} /> : null}
            <p className="mt-1 text-xs text-muted-foreground">
              {t.rich("uninstallNote", {
                proxy: "deplo-traefik",
                flag: "--purge-data",
                code: (c) => <code>{c}</code>,
                strong: (c) => <strong className="text-foreground">{c}</strong>,
              })}{" "}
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
              {tc("done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The last row of Settings. */
export function RemoveServerRow({ server }: { server: ServerSummary }) {
  const t = useTranslations("servers");
  const [open, setOpen] = React.useState(false);
  return (
    <Card className="border-destructive-wash-strong">
      <SettingItem
        icon={Trash2}
        title={t("actions.remove")}
        description={
          server.isDeploHost ? t("remove.rowHost") : t("remove.rowOther")
        }
        control={
          <Button
            variant="destructive"
            onClick={() => setOpen(true)}
            disabled={server.isDeploHost}
          >
            {t("actions.remove")}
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
  const t = useTranslations("servers");
  const tc = useTranslations("common");
  const { blockers, error, refresh } = useRemovalBlockers(server.id);
  const clear = blockers !== null && isClear(blockers);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {t("remove.confirmTitle", { name: server.name })}
        </DialogTitle>
        <DialogDescription>
          {blockers && !clear ? (
            <>
              {t.rich("remove.blocked", {
                strong: (c) => <strong>{c}</strong>,
              })}{" "}
              <DocsLink topic="servers.remove" />
            </>
          ) : (
            <>
              {t.rich("remove.clear", {
                strong: (c) => <strong>{c}</strong>,
              })}{" "}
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
            <Spinner className="size-4" />
            {t("remove.checking")}
          </p>
        )
      ) : clear ? (
        <div className="grid gap-3">
          {blockers.copying.length > 0 && (
            <ConsequenceNote>
              {t("remove.copying", {
                names: blockers.copying.join(", "),
                count: blockers.copying.length,
              })}
            </ConsequenceNote>
          )}
          <ConsequenceNote>{t("remove.nothingUninstalled")}</ConsequenceNote>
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
          {tc("cancel")}
        </Button>
        <Button
          variant="destructive"
          onClick={onRemove}
          disabled={pending || !clear}
        >
          {pending ? t("remove.removing") : t("actions.remove")}
        </Button>
      </DialogFooter>
    </>
  );
}
