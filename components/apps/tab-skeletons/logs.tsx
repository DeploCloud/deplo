"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ContainerLogsSkeleton } from "@/components/apps/container-logs-skeleton";

// Wrapped like the page wraps LiveLogs.
export function LogsSkeleton() {
  const t = useTranslations("overview.appCard");
  const slug = useParams<{ slug: string }>().slug;
  return (
    <div aria-busy className="flex min-h-0 flex-1 flex-col">
      <ContainerLogsSkeleton
        title={{ label: t("nameLabel"), href: `/apps/${slug}` }}
      />
    </div>
  );
}
