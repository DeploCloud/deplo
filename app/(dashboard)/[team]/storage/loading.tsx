"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import {
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { StorageTabs } from "@/components/storage/storage-tabs";
import {
  useCardsSlide,
  useSkeletonSlide,
} from "@/components/shared/cards-slide";
import { DatabasesToolbar } from "@/components/storage/databases-toolbar";
import { gridClass } from "@/components/storage/databases-grid";
import { DatabaseCardSkeleton } from "@/components/storage/database-card";
import { MARQUEE_BOX } from "@/components/shared/card-selection";

const TABS = ["databases", "destinations", "backups"] as const;
const noop = () => {};

export default function Loading() {
  const { ref } = useCardsSlide<HTMLDivElement>(useSkeletonSlide(), "");
  const t = useTranslations("databases.storage");
  const tn = useTranslations("shell.nav.label");
  const tc = useTranslations("databases.create");
  return (
    <div ref={ref} className="space-y-3" aria-busy>
      <PageHeader
        docs="databases.overview"
        title={tn("storage")}
        description={t("description")}
      />
      <StorageTabs defaultTab="databases" skeleton>
        <UnderlineTabsList>
          {TABS.map((value) => (
            <UnderlineTabsTrigger key={value} value={value}>
              {t(`tabs.${value}`)}
              <Bone box className="ml-2">
                <Badge variant="muted">1</Badge>
              </Bone>
            </UnderlineTabsTrigger>
          ))}
        </UnderlineTabsList>
        <TabsContent value="databases" className="space-y-4">
          <div className="space-y-4">
            <DatabasesToolbar
              query=""
              onQuery={noop}
              engines={[]}
              onEngines={noop}
              statuses={[]}
              onStatuses={noop}
              view="grid"
              onView={noop}
              createButton={
                <Bone box>
                  <Button>
                    <Plus className="size-4" />
                    {tc("button")}
                  </Button>
                </Bone>
              }
            />
            <div className="relative min-h-[60vh]">
              <div className={MARQUEE_BOX} />
              <div className={gridClass("grid")}>
                {[0, 1, 2].map((i) => (
                  <DatabaseCardSkeleton key={i} />
                ))}
              </div>
            </div>
          </div>
        </TabsContent>
      </StorageTabs>
    </div>
  );
}
