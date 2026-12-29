"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { TriangleAlert } from "lucide-react";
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
  acknowledgeConsole,
  useConsoleAck,
} from "@/components/apps/console-ack";
import { DocsLink } from "@/components/ui/docs-link";

export function ConsoleWarningGate({ href }: { href: string }) {
  const t = useTranslations("monitoring.console.gate");
  const acknowledged = useConsoleAck();
  const router = useRouter();
  if (acknowledged !== false) return null;

  return (
    <Dialog open>
      <DialogContent
        hideClose
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          document
            .querySelector<HTMLElement>(".xterm-helper-textarea")
            ?.focus();
        }}
        className="max-w-md"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <TriangleAlert className="size-5 text-[var(--warning)]" />
            {t("title")}
          </DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="console.overview" />
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => router.push(href)}>
            {t("leave")}
          </Button>
          <Button onClick={acknowledgeConsole}>{t("understand")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
