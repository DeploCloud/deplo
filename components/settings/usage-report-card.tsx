"use client";

import * as React from "react";
import { Eye } from "lucide-react";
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
import { ToggleRow } from "@/components/settings/deplo-settings-panel/general-parts";
import { Switch } from "@/components/ui/switch";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { CopyButton } from "@/components/shared/copy-button";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { useFormats } from "@/lib/i18n/format";
import { useBrand } from "@/components/brand/brand-provider";
import { PRODUCT } from "@/lib/branding/current";

export function UsageReportCard({
  enabled,
  forcedOff,
}: {
  enabled: boolean;
  forcedOff: boolean;
}) {
  const t = useTranslations("platform.usage");
  const { whiteLabeled } = useBrand();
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
    <ToggleRow
      id="usage-reports-row"
      changed={draft.dirty}
      title={t("title")}
      htmlFor="usage-reports-enabled"
      info={
        <>
          {t("description")} {t("info")}
          {whiteLabeled && <> {t("recipient", { product: PRODUCT })}</>}
        </>
      }
      docs="instance.usageReports"
      note={forcedOff ? t("forcedOff") : null}
      control={
        <>
          <SimpleTooltip content={t("see")}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
              aria-label={t("see")}
              onClick={showReport}
            >
              <Eye />
            </Button>
          </SimpleTooltip>
          <Switch
            id="usage-reports-enabled"
            checked={forcedOff ? false : draft.value}
            disabled={forcedOff}
            onCheckedChange={draft.set}
          />
        </>
      }
    >
      <UsageReportDialog open={open} onOpenChange={setOpen} preview={preview} />
    </ToggleRow>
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
              <div className="absolute end-2 top-2 z-10">
                <CopyButton value={preview.report.json} />
              </div>
              <pre className="max-h-[50vh] overflow-auto rounded-xl border border-border bg-surface p-3 pe-12 font-mono text-xs text-muted-foreground">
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
