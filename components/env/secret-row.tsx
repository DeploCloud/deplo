"use client";

import { KeyRound } from "lucide-react";
import { useTranslations } from "next-intl";

import { Switch } from "@/components/ui/switch";

export function SecretRow({
  secret,
  onChange,
}: {
  secret: boolean;
  onChange: (v: boolean) => void;
}) {
  const t = useTranslations("env");
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
      <div className="flex items-start gap-2.5">
        <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div>
          <p className="text-sm leading-none font-medium">
            {t("fields.secret")}
          </p>
          <p className="mt-1.5 text-xs text-balance text-muted-foreground">
            {t("secretRow.hint")}
          </p>
        </div>
      </div>
      <Switch
        checked={secret}
        onCheckedChange={onChange}
        aria-label={t("fields.secret")}
      />
    </div>
  );
}
