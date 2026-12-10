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
  const [pendingHref, setHref] = React.useState<string | null>(null);
  const blockedRef = React.useRef(onBlocked);
  React.useLayoutEffect(() => {
    blockedRef.current = onBlocked;
  });
  const setPendingHref = React.useCallback((href: string | null) => {
    setHref(href);
    blockedRef.current?.(href !== null);
  }, []);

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
      setPendingHref(href);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [when, setPendingHref]);

  return (
    <Dialog
      open={pendingHref !== null}
      onOpenChange={(o) => !o && setPendingHref(null)}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title ?? t("title")}</DialogTitle>
          <DialogDescription className="text-balance">
            {description ?? t("description")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setPendingHref(null)}>
            {cancelLabel ?? tp("keepEditing")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              const href = pendingHref;
              setPendingHref(null);
              if (href) router.push(href);
            }}
          >
            {confirmLabel ?? t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
