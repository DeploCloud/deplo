"use client";

import { useLocale, useTranslations } from "next-intl";

import { useBrand } from "@/components/brand/brand-provider";

import { cn } from "@/lib/utils";
import { docsUrl, type DocsTopic } from "@/lib/docs";

export function DocsLink({
  topic,
  label,
  className,
}: {
  topic: DocsTopic;
  label?: string;
  className?: string;
}) {
  const t = useTranslations("common");
  const locale = useLocale();
  // DEP-302: one switch hides every "Learn more"; it never points at another manual.
  if (!useBrand().docsLinks) return null;
  return (
    <a
      href={docsUrl(topic, locale)}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "font-medium text-foreground underline underline-offset-2 hover:no-underline",
        className,
      )}
    >
      {label ?? t("learnMore")}
    </a>
  );
}
