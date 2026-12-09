"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { FileText } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/shared/copy-button";
import { gqlAction } from "@/lib/graphql-client";
import { DocsLink } from "@/components/ui/docs-link";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";

const TextEditor = dynamic(
  () => import("./text-editor").then((m) => m.TextEditor),
  {
    ssr: false,
    loading: () => (
      <Skeleton className="h-64 rounded-xl border border-input bg-surface" />
    ),
  },
);

export function FullComposeDialog({ appId }: { appId: string }) {
  const t = useTranslations("app.fullCompose");
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [yaml, setYaml] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setLoading(true);
    setError(null);
    gqlAction(
      `mutation($appId: ID!) { renderComposeStack(id: $appId) }`,
      { appId },
      (d: { renderComposeStack: string | null }) => d.renderComposeStack,
    )
      .then((res) => {
        if (res.ok) setYaml(res.data ?? null);
        else setError(res.error);
      })
      .catch(() => setError(t("failed")))
      .finally(() => setLoading(false));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <FileText className="size-4" />
          {t("open")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="compose.differences" />
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Spinner className="size-4" />
            {t("rendering")}
          </div>
        ) : error ? (
          <p className="py-8 text-center text-sm text-destructive">{error}</p>
        ) : yaml ? (
          <div className="relative">
            <CopyButton value={yaml} className="absolute top-2 right-2 z-10" />
            <TextEditor
              value={yaml}
              onChange={() => {}}
              readOnly
              language="yaml"
              minHeight={200}
            />
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {t("empty")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
