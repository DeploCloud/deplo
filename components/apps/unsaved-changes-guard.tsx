"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

type Leave = () => void;

let holder: ((leave: Leave) => void) | null = null;

/** Holds every `leavePage` until the page's own guard has asked; the returned function lets go. */
export function holdLeaving(ask: (leave: Leave) => void): () => void {
  holder = ask;
  return () => {
    if (holder === ask) holder = null;
  };
}

/** A way out of the page that is not a link (the command palette, a team switch) asks about unsaved changes first. */
export function leavePage(leave: Leave): void {
  if (holder) holder(leave);
  else leave();
}

export function UnsavedChangesGuard({
  when,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onBlocked,
}: {
  when: boolean;
  onBlocked?: (blocked: boolean) => void;
  title?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}) {
  const t = useTranslations("shared.unsavedGuard");
  const tp = useTranslations("common.discardPrompt");
  const router = useRouter();
  const [pending, setLeave] = React.useState<{ leave: Leave } | null>(null);
  const blockedRef = React.useRef(onBlocked);
  React.useLayoutEffect(() => {
    blockedRef.current = onBlocked;
  });
  const setPending = React.useCallback((leave: Leave | null) => {
    setLeave(leave && { leave });
    blockedRef.current?.(leave !== null);
  }, []);

  React.useEffect(() => {
    if (when) return holdLeaving(setPending);
  }, [when, setPending]);

  React.useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [when]);

  React.useEffect(() => {
    if (!when) return;
    const onClick = (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const anchor = (e.target as HTMLElement | null)?.closest("a");
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      const href = anchor.getAttribute("href");
      if (!href) return;
      if (
        /^[a-z]+:/i.test(href) ||
        href.startsWith("//") ||
        href.startsWith("#")
      ) {
        return;
      }
      if (href === window.location.pathname + window.location.search) return;
      // Capture phase + stopPropagation runs before Next's delegated Link handler.
      e.preventDefault();
      e.stopPropagation();
      setPending(() => router.push(href));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [when, setPending, router]);

  return (
    <Dialog
      open={pending !== null}
      onOpenChange={(o) => !o && setPending(null)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title ?? t("title")}</DialogTitle>
          <DialogDescription>
            {description ?? t("description")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setPending(null)}>
            {cancelLabel ?? tp("keepEditing")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              setPending(null);
              pending?.leave();
            }}
          >
            {confirmLabel ?? t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
