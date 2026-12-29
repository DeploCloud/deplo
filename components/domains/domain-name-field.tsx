"use client";

import { Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import { regenerateAutoDomain } from "@/lib/domains/auto-domain-suggestion";

export function DomainNameField({
  id,
  value,
  onChange,
  suggestedDomain,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (name: string) => void;
  suggestedDomain?: string;
  disabled?: boolean;
}) {
  const t = useTranslations("domains.nameField");
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel
          htmlFor={id}
          info={suggestedDomain ? t("generateInfo") : t("info")}
          docs="domains.noDomainYet"
        >
          {t("label")}
        </FieldLabel>
        {suggestedDomain && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground"
            disabled={disabled}
            onClick={() =>
              onChange(regenerateAutoDomain(suggestedDomain, value))
            }
          >
            <Sparkles className="size-3.5" />
            {t("generate")}
          </Button>
        )}
      </div>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="app.example.com"
        className="font-mono text-sm"
        disabled={disabled}
      />
    </div>
  );
}
