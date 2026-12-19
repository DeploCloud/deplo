"use client";

import { useTranslations } from "next-intl";
import { Archive, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Collapse } from "@/components/shared/collapse";
import { useLastShown } from "@/components/shared/use-last-shown";
import { SettingCard } from "@/components/settings/deplo-settings-panel/setting-item";
import type { RemovedExtensionData } from "@/lib/data/extension-storage/removed";
import { useFormats } from "@/lib/i18n/format";

/** What uninstalled extensions left behind; hidden while there is nothing. On a phone, Delete is its icon. */
export function RemovedDataCard({
  items,
  onDelete,
}: {
  items: RemovedExtensionData[];
  onDelete: (d: RemovedExtensionData) => void;
}) {
  const t = useTranslations("platform.extensions.removedData");
  const f = useFormats();
  const shown = useLastShown(items.length ? items : null) ?? [];
  return (
    <Collapse open={items.length > 0} className="pt-4">
      <SettingCard title={t("title")}>
        <AnimatedHeight scroll={false}>
          <div className="divide-y divide-border">
            {shown.map((d) => (
              <div key={d.slug} className="flex items-center gap-3 p-4 sm:px-5">
                <div className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-secondary">
                  <Archive
                    className="size-5 text-muted-foreground"
                    aria-hidden
                  />
                </div>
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
              </div>
            ))}
          </div>
        </AnimatedHeight>
      </SettingCard>
    </Collapse>
  );
}
