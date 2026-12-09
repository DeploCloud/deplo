"use client";

import * as React from "react";
import { CircleHelp } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { DocsLink } from "@/components/ui/docs-link";
import type { DocsTopic } from "@/lib/docs";

export function WhatCanIDo({
  children,
  docs,
}: {
  children: React.ReactNode;
  docs: DocsTopic;
}) {
  const t = useTranslations("common");
  return (
    <Popover>
      <PopoverTrigger className="inline-flex cursor-pointer items-baseline gap-1 text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
        <CircleHelp className="size-3.5 self-center" aria-hidden />
        {t("whatCanIDo")}
      </PopoverTrigger>
      <PopoverContent align="start" className="text-sm leading-6">
        {children}
        <DocsLink topic={docs} className="mt-1.5 block w-fit" />
      </PopoverContent>
    </Popover>
  );
}
