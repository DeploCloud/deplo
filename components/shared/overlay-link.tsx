"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { cn } from "@/lib/utils";

export function OverlayLink({
  href,
  label,
  inert = false,
}: {
  href: string;
  label: string;
  inert?: boolean;
}) {
  const t = useTranslations("shared");
  return (
    <Link
      href={href}
      aria-label={t("open", { name: label })}
      tabIndex={inert ? -1 : undefined}
      aria-hidden={inert || undefined}
      className={cn(
        "absolute inset-0 z-0 rounded-xl",
        inert ? "pointer-events-none cursor-default" : "cursor-pointer",
      )}
    />
  );
}
