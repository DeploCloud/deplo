"use client";

import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";

import * as React from "react";
import { Minus, Plus, Type } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SimpleTooltip } from "@/components/ui/tooltip";
import {
  LOGS_DISPLAY_DEFAULTS as DEFAULTS,
  LOGS_DISPLAY_KEY,
  LOG_LEADINGS,
  MAX_LOG_SIZE,
  MIN_LOG_SIZE,
  clampLogSize,
  parseLogsDisplay,
  type LogsDisplay,
} from "@/lib/logs/logs-display";
import { cn } from "@/lib/utils";

function read(): LogsDisplay {
  try {
    return parseLogsDisplay(localStorage.getItem(LOGS_DISPLAY_KEY));
  } catch {
    return DEFAULTS;
  }
}

function apply({ size, leading }: LogsDisplay) {
  const root = document.documentElement.style;
  root.setProperty("--log-fs", `${size}px`);
  root.setProperty("--log-lh", String(leading));
}

export function LogsDisplayVars() {
  React.useEffect(() => {
    apply(read());
  }, []);
  return null;
}

export function LogsDisplayMenu({ className }: { className?: string }) {
  const t = useTranslations("shared.logsDisplay");
  const tc = useTranslations("common");
  const [display, setDisplay] = React.useState<LogsDisplay>(DEFAULTS);

  function update(next: LogsDisplay) {
    setDisplay(next);
    apply(next);
    try {
      localStorage.setItem(LOGS_DISPLAY_KEY, JSON.stringify(next));
    } catch {}
  }

  const isDefault =
    display.size === DEFAULTS.size && display.leading === DEFAULTS.leading;

  return (
    <Popover onOpenChange={(open) => open && setDisplay(read())}>
      <SimpleTooltip content={t("display")}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            aria-label={t("display")}
            className={cn("size-9", className)}
          >
            <Type className="size-3.5" />
          </Button>
        </PopoverTrigger>
      </SimpleTooltip>

      <PopoverContent align="end" aria-label={t("menu")} className="w-56 p-3">
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {t("textSize")}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={t("decrease")}
                disabled={display.size <= MIN_LOG_SIZE}
                onClick={() =>
                  update({ ...display, size: clampLogSize(display.size - 1) })
                }
              >
                <Minus className="size-3.5" />
              </Button>
              <span
                aria-live="polite"
                className="flex-1 text-center font-mono text-sm tabular-nums"
              >
                {`${display.size}px`}
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={t("increase")}
                disabled={display.size >= MAX_LOG_SIZE}
                onClick={() =>
                  update({ ...display, size: clampLogSize(display.size + 1) })
                }
              >
                <Plus className="size-3.5" />
              </Button>
            </div>
          </div>

          <div className="grid gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {t("lineSpacing")}
            </span>
            <SlidingButtonGroup
              className="grid grid-cols-3 gap-1 border-0 p-0"
              aria-label={t("lineSpacing")}
            >
              {LOG_LEADINGS.map((l) => (
                <Button
                  key={l.value}
                  size="sm"
                  variant="ghost"
                  aria-pressed={display.leading === l.value}
                  onClick={() => update({ ...display, leading: l.value })}
                >
                  {t(`leading.${l.key}`)}
                </Button>
              ))}
            </SlidingButtonGroup>
          </div>

          <Button
            size="sm"
            variant="ghost"
            disabled={isDefault}
            className="text-muted-foreground"
            onClick={() => update(DEFAULTS)}
          >
            {tc("reset")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
