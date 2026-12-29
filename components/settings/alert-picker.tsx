"use client";

import * as React from "react";
import {
  Archive,
  ChevronDown,
  Clock,
  Database,
  Globe,
  LayoutGrid,
  PanelsTopLeft,
  Rocket,
  Server,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Collapse } from "@/components/shared/collapse";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoTip } from "@/components/ui/info-tip";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  ALERT_CATEGORIES,
  DEFAULT_ALERTS,
  type AlertCategoryKey,
} from "@/lib/alerts";
import { ALL_ALERTS, type AlertKey } from "@/lib/types/notification";
import { cn } from "@/lib/utils";

const CATEGORY_ICON: Record<AlertCategoryKey, LucideIcon> = {
  deployments: Rocket,
  apps: LayoutGrid,
  crons: Clock,
  databases: Database,
  backups: Archive,
  servers: Server,
  instance: PanelsTopLeft,
  security: ShieldCheck,
  domains: Globe,
};

export function AlertPicker({
  alerts,
  onChange,
  disabled = false,
}: {
  alerts: AlertKey[];
  onChange: (next: AlertKey[]) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("integrations.alerts");
  const [open, setOpen] = React.useState<AlertCategoryKey | null>(null);
  const baseId = React.useId();
  const enabled = new Set(alerts);

  function setMany(keys: AlertKey[], on: boolean) {
    onChange(
      ALL_ALERTS.filter((a) => (keys.includes(a) ? on : enabled.has(a))),
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-medium">
            {t("title")}{" "}
            <span className="font-normal text-muted-foreground tabular-nums">
              ({alerts.length}/{ALL_ALERTS.length})
            </span>
          </h3>
          <InfoTip content={t("hint")} docs="notifications.events" />
        </div>
        {!disabled && (
          <button
            type="button"
            onClick={() => onChange([...DEFAULT_ALERTS])}
            className="rounded text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {t("resetDefaults")}
          </button>
        )}
      </div>

      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {ALERT_CATEGORIES.map((cat) => {
          const Icon = CATEGORY_ICON[cat.key];
          const label = t(`categories.${cat.key}.label`);
          const on = cat.alerts.filter((a) => enabled.has(a)).length;
          const expanded = open === cat.key;
          const panel = `${baseId}-${cat.key}`;
          return (
            <section key={cat.key}>
              <div className="flex items-center gap-3 px-3 transition-colors hover:bg-accent">
                <Checkbox
                  checked={
                    on === cat.alerts.length || (on > 0 && "indeterminate")
                  }
                  disabled={disabled}
                  onCheckedChange={(v) => setMany(cat.alerts, v === true)}
                  aria-label={label}
                />
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={panel}
                  onClick={() => setOpen(expanded ? null : cat.key)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded py-2.5 text-start focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {label}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {on}/{cat.alerts.length}
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground transition-transform",
                      expanded && "rotate-180",
                    )}
                  />
                </button>
              </div>
              <div id={panel}>
                <Collapse
                  open={expanded}
                  className="grid gap-x-4 gap-y-2.5 ps-10 pe-3 pt-1 pb-3 sm:grid-cols-2"
                >
                  {cat.alerts.map((alert) => (
                    <SimpleTooltip
                      key={alert}
                      content={t(`catalog.${alert}.description`)}
                    >
                      <label
                        className={cn(
                          "flex w-fit max-w-full items-start gap-2.5 text-sm",
                          !disabled && "cursor-pointer",
                        )}
                      >
                        <Checkbox
                          checked={enabled.has(alert)}
                          disabled={disabled}
                          onCheckedChange={(v) => setMany([alert], v === true)}
                          className="mt-0.5"
                        />
                        {t(`catalog.${alert}.label`)}
                      </label>
                    </SimpleTooltip>
                  ))}
                </Collapse>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
