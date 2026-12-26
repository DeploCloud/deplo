"use client";

import { useTranslations } from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { BreadcrumbGraph } from "@/lib/breadcrumb-model";
import type { TeamIdentity } from "@/lib/types/team";
import { cn } from "@/lib/utils";
import { closePalette, usePaletteGeneration } from "../palette-open";
import { PaletteBody } from "./palette-body";

export interface CommandPaletteProps {
  userId: string;
  team: TeamIdentity;
  teams: {
    id: string;
    name: string;
    slug: string;
    avatarUrl?: string | null;
  }[];
  breadcrumb: BreadcrumbGraph;
  capabilities: string[];
  isAdmin: boolean;
}

export function PaletteDialog({
  open,
  ...props
}: CommandPaletteProps & { open: boolean }) {
  const t = useTranslations("shell");
  const generation = usePaletteGeneration();

  return (
    <Dialog open={open} onOpenChange={(next) => !next && closePalette()}>
      <DialogContent
        selfManaged
        hideClose
        overlayClassName="bg-black/60 backdrop-blur-lg"
        className={cn(
          "top-[12vh] flex max-w-2xl translate-y-0 flex-col gap-0 overflow-hidden p-0",
          "glass bg-background/30 backdrop-blur-xl",
          "max-md:h-[calc(100dvh-var(--sheet-top-gap))] max-md:pt-6",
        )}
      >
        <DialogTitle className="sr-only">{t("search")}</DialogTitle>
        <DialogDescription className="sr-only">
          {t("palette.description")}
        </DialogDescription>
        <PaletteBody key={generation} {...props} />
      </DialogContent>
    </Dialog>
  );
}
