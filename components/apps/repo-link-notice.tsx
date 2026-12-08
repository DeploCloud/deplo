"use client";

import * as React from "react";
import { TriangleAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";

import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";

export function RepoLinkNotice({
  slug,
  repoName,
}: {
  slug: string;
  repoName: string;
}) {
  const t = useTranslations("newApp");
  const key = `deplo:repo-link-dismissed:${slug}`;
  const [dismissed, setDismissed] = React.useState<string | null>(null);

  React.useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDismissed(window.localStorage.getItem(key) ?? "");
    } catch {
      setDismissed("");
    }
  }, [key]);

  if (dismissed === null || dismissed === repoName) return null;

  function dismiss() {
    try {
      window.localStorage.setItem(key, repoName);
    } catch {}
    setDismissed(repoName);
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning-wash-strong px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2.5 text-sm">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="space-y-1">
          <p className="font-medium">{t("repoLink.title")}</p>
          <p className="text-muted-foreground">
            {t.rich("repoLink.body", {
              repo: repoName,
              name: (c) => (
                <span className="font-medium text-foreground">{c}</span>
              ),
            })}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button asChild size="sm" variant="outline">
          <Link href={`/apps/${slug}/settings/deployments`}>
            {t("repoLink.settings")}
          </Link>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("dismiss")}
          onClick={dismiss}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
