"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

export function CopyButton({
  value,
  className,
  size = "icon-sm",
  label,
}: {
  value: string | (() => string);
  className?: string;
  size?: "icon" | "icon-sm" | "sm";
  label?: string;
}) {
  const t = useTranslations("shared");
  const tc = useTranslations("common");
  const [copied, setCopied] = React.useState(false);

  async function copy() {
    if (!(await copyText(typeof value === "function" ? value() : value)))
      return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (label) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={copy}
        className={className}
      >
        {copied ? <Check className="text-[var(--success)]" /> : <Copy />}
        {copied ? tc("copied") : label}
      </Button>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size={size}
      onClick={copy}
      className={cn("text-muted-foreground hover:text-foreground", className)}
      aria-label={t("copyToClipboard")}
    >
      {copied ? <Check className="text-[var(--success)]" /> : <Copy />}
    </Button>
  );
}
