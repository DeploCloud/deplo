"use client";

import { useLocale } from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ExtensionPageLink } from "@/lib/data/extension-pages";
import type { AppSlot } from "@/lib/data/extension-slots";
import type { Token } from "./call-client";
import { ExtensionShell } from "./extension-shell";

/** A slot action's page, over the App. */
export function SlotDialog({
  open,
  slot,
  frame,
  appId,
  opened,
  onOpen,
  onClose,
}: {
  open: boolean;
  slot: AppSlot;
  frame: NonNullable<AppSlot["frame"]>;
  appId: string;
  opened: { page: ExtensionPageLink; token: Token } | null;
  onOpen: (page: ExtensionPageLink) => void;
  onClose: () => void;
}) {
  const lang = useLocale();
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        selfManaged
        aria-describedby={undefined}
        className="h-[80dvh] max-w-3xl grid-rows-[auto_minmax(0,1fr)]"
      >
        <DialogHeader>
          <DialogTitle>{opened?.page.title}</DialogTitle>
        </DialogHeader>
        {opened && (
          <div className="flex min-h-0 flex-col">
            <ExtensionShell
              key={opened.page.path}
              installationId={slot.installationId}
              frameUrl={`${frame.base}#${opened.page.path}`}
              title={opened.page.title}
              lang={lang}
              messages={frame.messages}
              initialToken={opened.token}
              pages={frame.pages}
              appId={appId}
              onNavigate={onOpen}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
