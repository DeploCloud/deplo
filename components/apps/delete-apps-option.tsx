"use client";

import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/checkbox";

export function DeleteAppsOption({
  checked,
  onChange,
  count,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  count?: number;
}) {
  const t = useTranslations("overview.deleteApps");
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive-wash p-3 text-sm">
      <Checkbox
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        className="mt-0.5"
      />
      <span>
        <span className="font-medium">{t("title")}</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {count === undefined ? t("bodyAny") : t("body", { count })}
        </span>
      </span>
    </label>
  );
}
