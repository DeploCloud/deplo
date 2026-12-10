"use client";

import { useTranslations } from "next-intl";
import { Paintbrush } from "lucide-react";

import { BrandLogo } from "@/components/brand/brand-logo";
import { SettingCard } from "@/components/settings/deplo-settings-panel/setting-item";
import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
import Link from "@/components/ui/link";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { previewBrand, type BrandingDraft } from "./draft";

export const BRANDING_EDITOR_HREF = "/settings/platform/branding";

/** The brand as it stands, in both themes, and the way into the editor. */
export function BrandingTab({ branding }: { branding: BrandingDraft }) {
  const t = useTranslations("platform.branding.card");
  const brand = previewBrand(branding);
  const tile = (theme: "force-light" | "dark") => (
    <span
      className={cn(
        theme,
        "grid h-12 w-36 place-items-center overflow-hidden rounded-lg border border-border bg-background px-3",
      )}
    >
      <BrandLogo brand={brand} className="max-w-full text-sm" />
    </span>
  );
  return (
    <div id="branding" className="max-w-3xl scroll-mt-20">
      <SettingCard
        title={t("title")}
        action={
          <Button asChild size="sm">
            <Link href={BRANDING_EDITOR_HREF}>
              <Paintbrush className="size-4" />
              {t("edit")}
            </Link>
          </Button>
        }
      >
        <div className="space-y-4 p-4 sm:px-5">
          <p className="text-sm text-balance text-muted-foreground">
            {t("description")} <DocsLink topic="branding.overview" />
          </p>
          <div className="flex gap-2" aria-hidden>
            {tile("force-light")}
            {tile("dark")}
          </div>
        </div>
      </SettingCard>
    </div>
  );
}

export function BrandingSkeleton() {
  return (
    <div className="max-w-3xl" aria-busy>
      <Skeleton className="h-36 rounded-xl" />
    </div>
  );
}
