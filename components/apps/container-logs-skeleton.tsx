"use client";

import { useTranslations } from "next-intl";
import { Logs, Pause, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/shared/copy-button";
import { DownloadButton } from "@/components/shared/download-button";
import { LogLines } from "@/components/shared/log-line-row";
import { LogsDisplayMenu } from "@/components/shared/logs-display";
import {
  LogSearch,
  LogLevelFilter,
  useLogFilters,
  RUNTIME_LEVELS,
} from "@/components/logs/log-filters";
import { PaneTitleLink, type PaneTitle } from "@/components/shared/pane-title";
import { TimelineMenu, defaultTimeline } from "@/components/logs/timeline-menu";
import { DEFAULT_LOG_RANGE_DAYS } from "@/lib/types/deployment";
import { StreamStatus } from "./log-stream-status";

const NO_OP = () => {};

/** The pane before its page has loaded: the toolbar idle, the stream still connecting. */
export function ContainerLogsSkeleton({ title }: { title: PaneTitle }) {
  const t = useTranslations("app.logs");
  const filters = useLogFilters([], RUNTIME_LEVELS);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        inert
        className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2"
      >
        <Logs className="size-4 shrink-0 text-muted-foreground" />
        <PaneTitleLink title={title} loading />
        <StreamStatus status="connecting" />
        <LogSearch
          value=""
          onChange={NO_OP}
          className="basis-full sm:basis-auto"
        />
        <LogLevelFilter
          facet={filters.facet}
          values={[]}
          counts={filters.counts}
          onChange={NO_OP}
        />
        <TimelineMenu
          value={defaultTimeline(DEFAULT_LOG_RANGE_DAYS)}
          onChange={NO_OP}
          maxDays={DEFAULT_LOG_RANGE_DAYS}
          disabled
        />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            disabled
            aria-label={t("pause")}
            className="size-9"
          >
            <Pause className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            disabled
            aria-label={t("clear")}
            className="size-9"
          >
            <Trash2 className="size-3.5" />
          </Button>
          <LogsDisplayMenu />
          <CopyButton value="" className="size-9" />
          <DownloadButton value="" filename="logs.log" className="size-9" />
        </div>
      </div>
      <LogLines className="min-h-0 flex-1">
        <p className="text-[11px] text-zinc-500">{t("connecting")}</p>
      </LogLines>
    </div>
  );
}
