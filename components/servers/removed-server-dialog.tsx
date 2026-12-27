"use client";

import * as React from "react";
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
import { DocsLink } from "@/components/ui/docs-link";
import { Label } from "@/components/ui/label";
import { CommandLine } from "@/components/shared/code-block";

type RemovedServer = { name: string; command: string };

// Kept outside the removed server's own page, which is gone at its next refresh.
let removed: (RemovedServer & { open: boolean }) | null = null;
const listeners = new Set<() => void>();

function set(next: typeof removed) {
  removed = next;
  for (const listener of listeners) listener();
}

export const removedServer = () => removed;
export const showRemovedServer = (server: RemovedServer) =>
  set({ ...server, open: true });
// Closed, not cleared: the dialog still shows it on its way out.
export const closeRemovedServer = () =>
  set(removed && { ...removed, open: false });

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** The uninstall command of the server just removed, until it is closed. */
export function RemovedServerDialog() {
  const t = useTranslations("servers.remove");
  const tc = useTranslations("common");
  const server = React.useSyncExternalStore(
    subscribe,
    removedServer,
    () => null,
  );
  return (
    <Dialog
      open={server?.open ?? false}
      onOpenChange={(open) => {
        if (!open) closeRemovedServer();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("finishTitle", { name: server?.name ?? "" })}
          </DialogTitle>
          <DialogDescription>
            {t.rich("finishDescription", {
              strong: (c) => <strong>{c}</strong>,
            })}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label>{t("uninstallLabel")}</Label>
          {server ? <CommandLine command={server.command} /> : null}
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
          <Button onClick={closeRemovedServer}>{tc("done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
