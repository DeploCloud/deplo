"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface VariantOption {
  slug: string;
  name: string;
  href: string;
}

export function VariantPicker({
  variants,
  selected,
  className,
}: {
  variants: VariantOption[];
  selected: string;
  className?: string;
}) {
  const t = useTranslations("templates.variant");
  const router = useRouter();
  const [, startTransition] = React.useTransition();
  const [shown, showOptimistically] = React.useOptimistic(selected);

  return (
    <Select
      value={shown || undefined}
      onValueChange={(slug) => {
        const next = variants.find((v) => v.slug === slug);
        if (!next) return;
        startTransition(() => {
          showOptimistically(slug);
          router.replace(next.href, { scroll: false });
        });
      }}
    >
      <SelectTrigger
        aria-label={t("label")}
        className={cn("w-full sm:w-44", className)}
      >
        <SelectValue placeholder={t("placeholder")} />
      </SelectTrigger>
      <SelectContent>
        {variants.map((v) => (
          <SelectItem key={v.slug} value={v.slug}>
            {v.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
