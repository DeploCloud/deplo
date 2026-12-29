"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Archive, ChevronRight, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Collapse } from "@/components/shared/collapse";
import { useLastShown } from "@/components/shared/use-last-shown";
import type { RemovedExtensionData } from "@/lib/data/extensions/storage/removed";
import { useFormats } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

/** What uninstalled extensions left behind: one quiet line that opens; hidden while there is nothing. */
export function RemovedDataCard({
  items,
  onDelete,
}: {
  items: RemovedExtensionData[];
  onDelete: (d: RemovedExtensionData) => void;
}) {
  const t = useTranslations("platform.extensions.removedData");
  const f = useFormats();
  const [open, setOpen] = React.useState(false);
  const shown = useLastShown(items.length ? items : null) ?? [];
  return (
    <Collapse open={items.length > 0} className="pt-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-4 text-start text-sm text-muted-foreground transition-colors hover:text-foreground sm:px-5"
      >
        <Archive className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          {t("summary", {
            count: shown.length,
            size: f.bytes(shown.reduce((n, d) => n + d.bytes, 0)),
          })}
        </span>
        <ChevronRight
          aria-hidden
          className={cn(
            "size-4 shrink-0 transition-transform",
            open && "rotate-90",
          )}
        />
      </button>
      <Collapse open={open}>
        <AnimatedHeight scroll={false}>
          <ul className="divide-y divide-border">
            {shown.map((d) => (
              <li
                key={d.slug}
                className="flex items-center gap-3 px-4 py-3 sm:px-5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-sm font-medium">{d.name}</p>
                  <p className="text-xs text-balance text-muted-foreground">
                    {d.removedAt
                      ? t("meta", {
                          size: f.bytes(d.bytes),
                          when: f.timeAgo(d.removedAt),
                        })
                      : f.bytes(d.bytes)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0 max-sm:size-11 max-sm:px-0"
                  onClick={() => onDelete(d)}
                >
                  <Trash2 className="size-4" />
                  <span className="max-sm:sr-only">{t("delete")}</span>
                </Button>
              </li>
            ))}
          </ul>
        </AnimatedHeight>
      </Collapse>
    </Collapse>
  );
}
