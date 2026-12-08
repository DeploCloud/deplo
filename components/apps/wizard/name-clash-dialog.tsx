"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DocsLink } from "@/components/ui/docs-link";

export interface NameClash {
  name: string;
  owner: string;
  renamedTo: string;
}

export function NameClashDialog({
  clashes,
  open,
  onOpenChange,
  onRename,
  pending,
}: {
  clashes: NameClash[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRename: () => void;
  pending: boolean;
}) {
  const t = useTranslations("newApp.nameClash");
  const tc = useTranslations("common");
  const owners = [...new Set(clashes.map((c) => c.owner))];
  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              owners: owners.join(", "),
              strong: (c) => <strong>{c}</strong>,
            })}
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          {clashes.map((c) => (
            <li
              key={c.name}
              className="flex items-center justify-between gap-3 px-3 py-2"
            >
              <code className="font-mono">{c.name}</code>
              <span className="text-xs text-muted-foreground">
                {t("becomes")}
              </span>
              <code className="font-mono text-foreground">{c.renamedTo}</code>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          {t("hint")} <DocsLink topic="network.isolationClash" />
        </p>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            {tc("cancel")}
          </Button>
          <Button type="button" disabled={pending} onClick={onRename}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            {t("rename")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
