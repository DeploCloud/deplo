"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shared/page-header";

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
    <PageHeader
      level="section"
      title={t("title")}
      description={t.rich("description", { branch: () => branch })}
      actions={actions}
    />
  );
}
