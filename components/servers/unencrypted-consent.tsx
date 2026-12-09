"use client";

import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/checkbox";
import { DocsLink } from "@/components/ui/docs-link";

/** The admin accepts that, on an http Deplo, a server's install command travels unencrypted. */
export function UnencryptedConsent({
  checked,
  onCheckedChange,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("servers.add");
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-wash-strong p-3 text-sm leading-relaxed">
      <Checkbox
        checked={checked}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        disabled={disabled}
        className="mt-0.5"
      />
      <span>
        <span className="font-medium">{t("unencryptedLabel")}</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {t("unencryptedHint")} <DocsLink topic="servers.add" />
        </span>
      </span>
    </label>
  );
}
