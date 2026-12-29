"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

// The tab's heading; the page knows the branch, the loading state bones it.
export function PullRequestsIntro({
  branch,
  actions,
}: {
  branch: React.ReactNode;
  actions: React.ReactNode;
}) {
  const t = useTranslations("deployments.previews.intro");
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
          {t.rich("description", { branch: () => branch })}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
  );
}
