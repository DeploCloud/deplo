"use client";

import {
  StoreChipsSkeleton,
  StoreRailsSkeleton,
} from "@/components/templates/store-skeleton";
import { StoreHero } from "@/components/templates/template-store";
import { DEFAULT_STOREFRONT } from "@/lib/templates/storefront-default";

export default function Loading() {
  return (
    <div className="space-y-8" aria-busy>
      <StoreHero
        loading
        count={1000}
        query=""
        onQuery={() => {}}
        canDeploy
        templates={[]}
        constellation={DEFAULT_STOREFRONT.constellation}
      />
      <StoreChipsSkeleton />
      <StoreRailsSkeleton />
    </div>
  );
}
