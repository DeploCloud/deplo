"use client";

import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DocsLink } from "@/components/ui/docs-link";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";

export function SaveMetricsMenu({
  initialSaveMetrics,
  canManage,
}: {
  initialSaveMetrics: boolean;
  canManage: boolean;
}) {
  const t = useTranslations("monitoring.saveMetrics");
  const tp = useTranslations("permissions.caps");
  const [saveMetrics, setSaveMetrics] = React.useState(initialSaveMetrics);
  const [saving, setSaving] = React.useState(false);

  async function toggle(next: boolean) {
    setSaveMetrics(next);
    setSaving(true);
    try {
      const res = await gqlAction<
        { setSaveMetrics: { saveMetrics: boolean } },
        boolean
      >(
        `mutation SetSaveMetrics($enabled: Boolean!) {
          setSaveMetrics(enabled: $enabled) {
            saveMetrics
          }
        }`,
        { enabled: next },
        (d) => d.setSaveMetrics.saveMetrics,
      );
      if (!res.ok) {
        setSaveMetrics(!next);
        toast.error(res.error);
      }
    } finally {
      setSaving(false);
    }
  }

  const control = (
    <Switch
      checked={saveMetrics}
      onCheckedChange={toggle}
      disabled={!canManage || saving}
      aria-label={t("label")}
      className="mt-0.5"
    />
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" aria-label={t("options")}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm font-medium">{t("label")}</p>
            <p className="text-xs text-muted-foreground">
              {t("hint")}
              <DocsLink topic="monitoring.saveMetrics" className="ml-1.5" />
            </p>
          </div>
          {canManage ? (
            control
          ) : (
            <SimpleTooltip
              content={t("requires", {
                permission: tp("manage_monitoring.label"),
              })}
            >
              <span className="mt-0.5 inline-flex">{control}</span>
            </SimpleTooltip>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The trigger alone, while the setting loads. */
export function SaveMetricsMenuSkeleton() {
  const t = useTranslations("monitoring.saveMetrics");
  return (
    <Button variant="outline" size="icon" aria-label={t("options")} disabled>
      <MoreHorizontal className="size-4" />
    </Button>
  );
}
