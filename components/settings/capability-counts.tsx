"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { type Capability } from "@/lib/types/identity";
import { CAPABILITY_CATEGORIES } from "@/lib/capabilities";

/** How many permissions of each category a role or a token holds. */
export function CapabilityCounts({
  capabilities,
  loading,
}: {
  capabilities: Capability[];
  loading: boolean;
}) {
  const t = useTranslations("permissions.categories");
  return CAPABILITY_CATEGORIES.map((cat) => {
    const n = cat.caps.filter((c) => capabilities.includes(c)).length;
    return (
      <div
        key={cat.key}
        className="flex items-center justify-between gap-2 text-xs"
      >
        <span
          className={
            n === 0 ? "text-muted-foreground/60" : "text-muted-foreground"
          }
        >
          {t(`${cat.key}.label`)}
        </span>
        <Bone box loading={loading}>
          <Badge
            variant={n === 0 ? "muted" : "secondary"}
            className="tabular-nums"
          >
            {n}/{cat.caps.length}
          </Badge>
        </Bone>
      </div>
    );
  });
}
