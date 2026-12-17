"use client";

import { RefreshCw, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { RefreshLabel } from "./check-status-button";
import { Spinner } from "@/components/ui/spinner";

// The parts of the Servers page its loading state draws too.
export function ServersHeader({ actions }: { actions: React.ReactNode }) {
  const t = useTranslations("servers.list");
  return (
    <PageHeader
      docs="servers.overview"
      title={
        <span className="flex items-center gap-2">
          {t("title")}
          <InfoTip
            content={t.rich("info", {
              strong: (c) => <strong>{c}</strong>,
            })}
          />
        </span>
      }
      description={t("description")}
      actions={actions}
    />
  );
}

export function ServersHeaderActionsSkeleton() {
  const t = useTranslations("servers.list");
  return (
    <>
      {/* The page re-checks every server as it opens, so it starts on Refreshing. */}
      <Button variant="outline" size="sm" disabled>
        <Spinner icon={RefreshCw} className="size-4" />
        <RefreshLabel sweeping />
      </Button>
      <Button size="sm" disabled>
        <Plus className="size-4" />
        {t("add")}
      </Button>
    </>
  );
}
