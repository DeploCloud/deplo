"use client";

import * as React from "react";
import { toast } from "sonner";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

export function SetupKey({ secret }: { secret: string }) {
  const t = useTranslations("security.setupKey");
  const tc = useTranslations("common");
  const [revealed, setRevealed] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const grouped = React.useMemo(
    () => secret.replace(/(.{4})/g, "$1 ").trim(),
    [secret],
  );
  const cover = React.useMemo(
    () =>
      Array.from({ length: Math.ceil(secret.length / 4) }, () => "••••").join(
        " ",
      ),
    [secret.length],
  );

  async function copy() {
    if (!(await copyText(secret))) return;
    setCopied(true);
    toast.success(t("copied"));
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-surface p-3">
      <div className="flex items-center gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {t("title")}
        </span>
        <InfoTip content={t("info")} docs="team.twoFactor" />
      </div>

      {revealed ? (
        <code className="block font-mono text-xs leading-relaxed break-all select-all">
          {grouped}
        </code>
      ) : (
        <code
          aria-hidden
          className={cn(
            "block font-mono text-xs leading-relaxed break-all",
            "text-muted-foreground/70 select-none",
          )}
        >
          {cover}
        </code>
      )}
      {!revealed && <span className="sr-only">{t("hidden")}</span>}

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs"
          aria-pressed={revealed}
          onClick={() => setRevealed((v) => !v)}
        >
          {revealed ? (
            <EyeOff className="size-3.5" />
          ) : (
            <Eye className="size-3.5" />
          )}
          {revealed ? t("hide") : t("show")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs"
          onClick={copy}
        >
          {copied ? (
            <Check className="size-3.5 text-[var(--success)]" />
          ) : (
            <Copy className="size-3.5" />
          )}
          {tc("copy")}
        </Button>
      </div>
    </div>
  );
}
