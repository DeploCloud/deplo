"use client";

import * as React from "react";
import { BarChart3 } from "lucide-react";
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
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { Switch } from "@/components/ui/switch";
import { CopyButton } from "@/components/shared/copy-button";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { useHydrated } from "@/components/shared/use-hydrated";
import { useFormats } from "@/lib/i18n/format";
import { useBrand } from "@/components/brand/brand-provider";
import { PRODUCT } from "@/lib/branding/current";

export function UsageReportCard({
  enabled,
  forcedOff,
  lastSentAt,
}: {
  enabled: boolean;
  forcedOff: boolean;
  lastSentAt: string | null;
}) {
  const t = useTranslations("platform.usage");
  const { whiteLabeled } = useBrand();
  const f = useFormats();
  // The server's clock is not the viewer's, so the time waits for hydration.
  const hydrated = useHydrated();
  const draft = useSavedDraft(enabled, {
    anchor: "usage-reports-row",
    save: (next) =>
      gqlAction(
        /* GraphQL */ `
          mutation ($enabled: Boolean!) {
            setUsageReportsEnabled(enabled: $enabled) {
              usageReportsEnabled
            }
          }
        `,
        { enabled: next },
      ),
  });
  const on = draft.value;
  const [open, setOpen] = React.useState(false);
  const [preview, setPreview] = React.useState<PreviewState>({
    kind: "loading",
  });

  function showReport() {
    setPreview({ kind: "loading" });
    setOpen(true);
    void gqlAction<{ usageReport: UsageReportPreview }, UsageReportPreview>(
      /* GraphQL */ `
        query {
          usageReport {
            json
            instanceId
            lastSentAt
          }
        }
      `,
      undefined,
      (d) => d.usageReport,
    ).then((res) =>
      setPreview(
        res.ok && res.data
          ? { kind: "ready", report: res.data }
          : { kind: "error", message: res.ok ? t("noReport") : res.error },
      ),
    );
  }

  return (
    <SettingItem
      id="usage-reports-row"
      changed={draft.dirty}
      icon={BarChart3}
      title={t("title")}
      htmlFor="usage-reports-enabled"
      info={t("info")}
      description={
        <>
          <p>
            {t("description")} <DocsLink topic="instance.usageReports" />
          </p>
          {whiteLabeled && (
            <p className="mt-1">{t("recipient", { product: PRODUCT })}</p>
          )}
          <p className="mt-1 text-xs">
            {forcedOff
              ? t("forcedOff")
              : t("lastSent", {
                  when: lastSentAt
                    ? hydrated
                      ? f.dateTime(lastSentAt)
                      : ""
                    : t("never"),
                })}
          </p>
        </>
      }
      control={
        <>
          <Button variant="outline" size="sm" onClick={showReport}>
            {t("see")}
          </Button>
          <Switch
            id="usage-reports-enabled"
            checked={forcedOff ? false : on}
            disabled={forcedOff}
            onCheckedChange={draft.set}
          />
          <UsageReportDialog
            open={open}
            onOpenChange={setOpen}
            preview={preview}
          />
        </>
      }
    />
  );
}

interface UsageReportPreview {
  json: string;
  instanceId: string | null;
  lastSentAt: string | null;
}

type PreviewState =
  | { kind: "loading" }
  | { kind: "ready"; report: UsageReportPreview }
  | { kind: "error"; message: string };

function UsageReportDialog({
  open,
  onOpenChange,
  preview,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preview: PreviewState;
}) {
  const t = useTranslations("platform.usage.preview");
  const tu = useTranslations("platform.usage");
  const f = useFormats();
  const tc = useTranslations("common");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t.rich("description", {
              strong: (c) => <strong>{c}</strong>,
            })}
          </DialogDescription>
        </DialogHeader>
        {preview.kind === "error" ? (
          <p className="text-sm text-destructive">{preview.message}</p>
        ) : preview.kind === "ready" ? (
          <div className="grid gap-3">
            <div className="relative">
              <div className="absolute top-2 right-2 z-10">
                <CopyButton value={preview.report.json} />
              </div>
              <pre className="max-h-[50vh] overflow-auto rounded-xl border border-border bg-surface p-3 pr-12 font-mono text-xs text-muted-foreground">
                {preview.report.json}
              </pre>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("instanceId")}{" "}
              <span className="font-mono text-foreground">
                {preview.report.instanceId ?? t("assigned")}
              </span>
              {" · "}
              {tu("lastSent", {
                when: preview.report.lastSentAt
                  ? f.dateTime(preview.report.lastSentAt)
                  : tu("never"),
              })}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("building")}</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tc("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
