"use client";

import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import {
  DomainTableFrame,
  DomainsIntro,
} from "@/components/domains/domain-table";
import { DomainRowSkeleton } from "@/components/domains/domain-row-skeleton";

export function DomainsSkeleton() {
  const t = useTranslations("app.skeleton");
  return (
    <div aria-busy className="space-y-4">
      <DomainsIntro
        action={
          <Bone box>
            <Button size="sm" disabled>
              <Plus className="size-4" />
              {t("addDomain")}
            </Button>
          </Bone>
        }
      />
      <DomainTableFrame showContainer={false}>
        <DomainRowSkeleton />
      </DomainTableFrame>
    </div>
  );
}
