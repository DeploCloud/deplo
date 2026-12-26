"use client";

import { FileText, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import type { LintDiagnostic } from "@/lib/deploy/compose-lint/diagnostics";

export function ComposeSummary({
  services,
  diagnostics,
  onOpen,
}: {
  services: string[];
  diagnostics: LintDiagnostic[];
  onOpen: () => void;
}) {
  const t = useTranslations("newApp.composeSummary");
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
      <div className="flex min-w-0 items-center gap-3">
        <FileText className="size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">
            {services.length === 0
              ? t("noStack")
              : t("services", { count: services.length })}
          </p>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {errors > 0
              ? t("errors", { count: errors })
              : services.length === 0
                ? t("pastePrompt")
                : services.join(", ")}
          </p>
        </div>
      </div>
      <Button type="button" variant="outline" onClick={onOpen}>
        {services.length === 0 ? (
          <>
            <FileText className="size-4" />
            {t("write")}
          </>
        ) : (
          <>
            <Pencil className="size-4" />
            {t("edit")}
          </>
        )}
      </Button>
    </div>
  );
}
