"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DestinationCombobox } from "@/components/storage/destination-combobox";
import { gqlAction } from "@/lib/graphql-client";
import { noun, type BackupTarget, type Destination } from "./target";

export function BackUpNow({
  target,
  destinations,
  canTestDestinations,
  open,
  onOpenChange,
  onStart,
}: {
  target: BackupTarget;
  destinations: Destination[];
  canTestDestinations: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStart: (destinationId: string, run: () => Promise<unknown>) => void;
}) {
  const t = useTranslations("backups");
  const tc = useTranslations("common");
  const router = useRouter();
  const [destinationId, setDestinationId] = React.useState(
    destinations[0]?.id ?? "",
  );

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    onOpenChange(false);
    const mutation =
      target.kind === "app"
        ? `mutation($id: ID!, $destinationId: ID!) {
             runAppBackup(id: $id, destinationId: $destinationId)
           }`
        : `mutation($id: ID!, $destinationId: ID!) {
             runDatabaseBackup(databaseId: $id, destinationId: $destinationId)
           }`;
    onStart(destinationId, () =>
      gqlAction(mutation, { id: target.id, destinationId }).then((res) => {
        if (res.ok) toast.success(t("now.finished"));
        else {
          toast.error(res.error);
          onOpenChange(true);
        }
        router.refresh();
      }),
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("menu.backUpNow")}</DialogTitle>
          <DialogDescription>
            {target.kind === "app"
              ? t("now.appDescription")
              : t("now.databaseDescription")}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-2">
            <FieldLabel
              htmlFor="backup-now-destination"
              info={t("fields.destinationInfo.now")}
              docs="backups.destinations"
            >
              {t("fields.destination")}
            </FieldLabel>
            <DestinationCombobox
              id="backup-now-destination"
              destinations={destinations}
              value={destinationId}
              onChange={setDestinationId}
              sameDiskServerId={target.serverId}
              sameDiskNoun={noun(target)}
              canProbe={canTestDestinations}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={!destinationId}>
              {t("now.start")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
