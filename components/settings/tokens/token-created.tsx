"use client";

import Link from "@/components/ui/link";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/shared/copy-button";
import { CommandLine } from "@/components/shared/code-block";

export function TokenCreated({
  title,
  raw,
  name,
  granted,
  scope,
  publicUrl,
}: {
  /** "Token rerolled" after a reroll. */
  title?: string;
  raw: string;
  name: string;
  granted: number;
  scope: string;
  publicUrl: string;
}) {
  const t = useTranslations("tokens.created");
  const tl = useTranslations("tokens.list");
  const tc = useTranslations("common");
  const host = publicUrl.replace(/\/+$/, "") || "https://your-deplo-host";
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-medium">
          <Check className="size-5 text-[var(--success)]" />
          {title ?? t("title")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("copyNow")}</p>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
        <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
          {raw}
        </code>
        <CopyButton value={raw} />
      </div>

      <div>
        <p className="text-sm font-medium">{t("tryIt")}</p>
        <div className="mt-1">
          <CommandLine
            command={`curl -H "Authorization: Bearer ${raw}" -H "Content-Type: application/json" -d '{"query":"{ me { username } }"}' ${host}/api/graphql`}
          />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {name} ·{" "}
        {granted === 0 ? tl("viewOnly") : tl("permissions", { count: granted })}{" "}
        · {scope}
      </p>

      <div className="flex gap-2">
        <Button asChild>
          <Link href="/settings/tokens">{tc("done")}</Link>
        </Button>
      </div>
    </div>
  );
}
