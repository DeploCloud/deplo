"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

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
import { UnencryptedConsent } from "@/components/servers/unencrypted-consent";
import { gqlAction } from "@/lib/graphql-client";
import type { ServerSummary } from "./server-detail-tabs";

/** Mints a one-time install command; render `dialog` wherever `reissue` is called from. */
export function useInstallCommand(
  server: Pick<ServerSummary, "id" | "name" | "installUnencrypted">,
) {
  const t = useTranslations("servers");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [command, setCommand] = React.useState<string | null>(null);
  // On an http Deplo the admin accepts, every time, that the command travels unencrypted.
  const [asking, setAsking] = React.useState(false);
  const [accepted, setAccepted] = React.useState(false);

  function reissue() {
    if (!server.installUnencrypted) {
      mint(false);
      return;
    }
    setAccepted(false);
    setAsking(true);
  }

  function mint(acceptUnencrypted: boolean) {
    startTransition(async () => {
      const res = await gqlAction<{
        reissueServerBootstrap: { installCommand: string };
      }>(
        `mutation ReissueServerBootstrap($id: ID!, $acceptUnencrypted: Boolean) {
          reissueServerBootstrap(id: $id, acceptUnencrypted: $acceptUnencrypted) { installCommand }
        }`,
        { id: server.id, acceptUnencrypted },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (res.data) {
        setAsking(false);
        setCommand(res.data.reissueServerBootstrap.installCommand);
      }
    });
  }

  function close() {
    setAsking(false);
    setCommand(null);
    router.refresh();
  }

  const dialog = (
    <Dialog
      open={command !== null || asking}
      onOpenChange={(open) => !open && close()}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("install.title", { name: server.name })}</DialogTitle>
          <DialogDescription>
            {t.rich("install.description", {
              strong: (c) => <strong>{c}</strong>,
            })}
          </DialogDescription>
        </DialogHeader>
        {command !== null ? (
          <div className="space-y-2">
            <Label>{t("add.commandLabel")}</Label>
            <CommandLine command={command} />
            <p className="mt-1 text-xs text-muted-foreground">
              {t("install.note")}
            </p>
          </div>
        ) : (
          <UnencryptedConsent
            checked={accepted}
            onCheckedChange={setAccepted}
            disabled={pending}
          />
        )}
        <DialogFooter>
          {command !== null ? (
            <Button onClick={close}>{tc("done")}</Button>
          ) : (
            <>
              <Button variant="outline" onClick={close} disabled={pending}>
                {tc("cancel")}
              </Button>
              <Button
                onClick={() => mint(true)}
                disabled={!accepted || pending}
              >
                {t("actions.showInstall")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { reissue, pending, dialog };
}
