"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";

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
import { gqlAction } from "@/lib/graphql-client";
import type { ServerSummary } from "./server-detail-tabs";

/** Mints a one-time install command; render `dialog` wherever `reissue` is called from. */
export function useInstallCommand(server: Pick<ServerSummary, "id" | "name">) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [command, setCommand] = React.useState<string | null>(null);

  function reissue() {
    startTransition(async () => {
      const res = await gqlAction<{
        reissueServerBootstrap: { installCommand: string };
      }>(
        `mutation ReissueServerBootstrap($id: String!) {
          reissueServerBootstrap(id: $id) { installCommand }
        }`,
        { id: server.id },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (res.data) setCommand(res.data.reissueServerBootstrap.installCommand);
    });
  }

  function close() {
    setCommand(null);
    router.refresh();
  }

  const dialog = (
    <Dialog open={command !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Install command for {server.name}</DialogTitle>
          <DialogDescription>
            Run this once on the server. It installs the server agent, which{" "}
            <strong>connects to Deplo on its own</strong>.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label>Install command (shown once)</Label>
          {command ? <CommandLine command={command} /> : null}
          <p className="mt-1 text-xs text-muted-foreground">
            The command embeds a single-use token that expires in about an hour.
            If you lose it, get another one from this server&apos;s menu.
          </p>
        </div>
        <DialogFooter>
          <Button onClick={close}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { reissue, pending, dialog };
}
