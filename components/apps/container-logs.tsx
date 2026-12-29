"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  Logs,
  Boxes,
  RotateCcw,
  Pause,
  Play,
  Trash2,
  PlugZap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { CopyButton } from "@/components/shared/copy-button";
import { DownloadButton } from "@/components/shared/download-button";
import {
  LogLines,
  LogLinesNoMatch,
  LogRow,
} from "@/components/shared/log-line-row";
import { LogsDisplayMenu } from "@/components/shared/logs-display";
import {
  LogSearch,
  LogLevelFilter,
  useLogFilters,
  RUNTIME_LEVELS,
} from "@/components/logs/log-filters";
import { LogNoticeChip, type LogNotice } from "@/components/logs/log-notice";
import { PaneTitleLink, type PaneTitle } from "@/components/shared/pane-title";
import {
  TimelineMenu,
  defaultTimeline,
  formatLogClock,
  type LogTimeline,
} from "@/components/logs/timeline-menu";
import type { AppRuntimeView } from "@/components/apps/use-app-runtime";
import type { ConsoleInstance } from "@/lib/data/console";
import { stripAnsi } from "@/lib/logs/ansi";
import { useFormats } from "@/lib/i18n/format";
import { DEFAULT_LOG_RANGE_DAYS } from "@/lib/types/deployment";
import { cn } from "@/lib/utils";
import { Pulse } from "@/components/motion/pulse";
import { StreamStatus } from "./log-stream-status";
import { useLogStream } from "./use-log-stream";

export function ContainerLogs({
  appId,
  instances,
  runtime,
  apiBase,
  notice = null,
  title,
  toolbar,
  supportsTimeline = false,
  logMaxDays = DEFAULT_LOG_RANGE_DAYS,
  initialContainer,
}: {
  appId: string;
  instances: ConsoleInstance[];
  runtime?: AppRuntimeView | null;
  supportsTimeline?: boolean;
  logMaxDays?: number;
  notice?: LogNotice | null;
  title?: PaneTitle;
  toolbar?: React.ReactNode;
  apiBase?: string;
  initialContainer?: string;
}) {
  const t = useTranslations("app.logs");
  const [picked, setPicked] = React.useState(initialContainer);
  // A deploy can rename or drop the container that was on screen.
  const active = instances.find((i) => i.name === picked) ?? instances[0];
  const [timeline, setTimeline] = React.useState<LogTimeline>(() =>
    defaultTimeline(logMaxDays),
  );
  const [follow, setFollow] = React.useState(true);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const programmaticScroll = React.useRef(false);
  const base = apiBase ?? `/api/apps/${encodeURIComponent(appId)}/logs`;

  const { status, failure, output, lines, reopen, clear } = useLogStream({
    base,
    container: active.name,
    runtime,
    timeline,
    supportsTimeline,
  });

  const f = useFormats();
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (!timeline.timestamps || timeline.format !== "relative") return;
    const t = setInterval(tick, 10_000);
    return () => clearInterval(t);
  }, [timeline.timestamps, timeline.format]);

  React.useEffect(() => {
    if (!follow) return;
    const el = scrollRef.current;
    if (!el) return;
    programmaticScroll.current = true;
    el.scrollTop = el.scrollHeight;
  }, [output, follow]);

  const filters = useLogFilters(lines, RUNTIME_LEVELS);

  const plainOutput = React.useMemo(
    () =>
      filters.shown
        .map((l) =>
          l.ts && timeline.timestamps
            ? `${l.ts} ${stripAnsi(l.text)}`
            : stripAnsi(l.text),
        )
        .join("\n"),
    [filters.shown, timeline.timestamps],
  );

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    if (programmaticScroll.current) {
      programmaticScroll.current = false;
      return;
    }
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    setFollow(atBottom);
  }

  function switchInstance(name: string) {
    if (name === active.name) return;
    setFollow(true);
    setPicked(name);
    reopen();
  }

  function reconnect() {
    setFollow(true);
    reopen();
  }

  function resumeFollow() {
    setFollow(true);
    const el = scrollRef.current;
    if (el) {
      programmaticScroll.current = true;
      el.scrollTop = el.scrollHeight;
    }
  }

  const busy = status === "connecting" || status === "reattaching";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2">
        <Logs className="size-4 shrink-0 text-muted-foreground" />
        <PaneTitleLink title={title} />
        {toolbar}
        {instances.length > 1 ? (
          <Select value={active.name} onValueChange={switchInstance}>
            <SelectTrigger className="h-9 w-auto gap-2 px-3 font-mono text-xs">
              <Boxes className="size-3.5 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {instances.map((inst) => {
                const state = runtime?.containers.find(
                  (c) => c.name === inst.name,
                );
                const restarting = state?.state === "restarting";
                const up = state ? state.running : inst.running;
                return (
                  <SelectItem
                    key={inst.name}
                    value={inst.name}
                    className="font-mono text-xs"
                  >
                    <span className="flex items-center gap-2">
                      <Pulse active={restarting}>
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            restarting
                              ? "bg-[var(--warning)]"
                              : up
                                ? "bg-[var(--success)]"
                                : "bg-destructive",
                          )}
                        />
                      </Pulse>
                      {inst.replica ?? inst.service}
                      {inst.exposed ? (
                        <span className="text-[10px] text-muted-foreground">
                          {t("appTag")}
                        </span>
                      ) : null}
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        ) : title ? null : (
          <span className="shrink-0 font-mono text-xs">{active.name}</span>
        )}

        <LogNoticeChip notice={notice} />

        <StreamStatus status={status} />

        <LogSearch
          value={filters.state.q}
          onChange={(q) => filters.setState((s) => ({ ...s, q }))}
          className="basis-full sm:basis-auto"
        />
        <LogLevelFilter
          facet={filters.facet}
          values={filters.state.levels}
          counts={filters.counts}
          onChange={(levels) => filters.setState((s) => ({ ...s, levels }))}
        />
        <TimelineMenu
          value={timeline}
          onChange={setTimeline}
          maxDays={logMaxDays}
          disabled={!supportsTimeline}
        />

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <SimpleTooltip content={follow ? t("pause") : t("resume")}>
            <Button
              variant="ghost"
              onClick={() => (follow ? setFollow(false) : resumeFollow())}
              aria-label={follow ? t("pause") : t("resume")}
              className="size-9"
            >
              {follow ? (
                <Pause className="size-3.5" />
              ) : (
                <Play className="size-3.5" />
              )}
            </Button>
          </SimpleTooltip>
          <SimpleTooltip content={t("clear")}>
            <Button
              variant="ghost"
              onClick={clear}
              aria-label={t("clear")}
              className="size-9"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </SimpleTooltip>
          <LogsDisplayMenu />
          <CopyButton value={plainOutput} className="size-9" />
          <DownloadButton
            value={plainOutput}
            filename={`${active.name}.log`}
            className="size-9"
          />
          {status === "ended" || status === "error" ? (
            <SimpleTooltip content={t("reconnect")}>
              <Button
                variant="ghost"
                onClick={reconnect}
                aria-label={t("reconnect")}
                className="size-9"
              >
                <RotateCcw className="size-3.5" />
              </Button>
            </SimpleTooltip>
          ) : null}
        </div>
      </div>

      <LogLines ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1">
        {filters.shown.map((l, i) => (
          <LogRow
            key={i}
            level={l.level}
            text={l.text}
            time={
              l.ts && timeline.timestamps
                ? formatLogClock(l.ts, timeline.format, f.timeAgoShort)
                : undefined
            }
            tintMessage={false}
            zebra={i % 2 === 1}
            chip="auto"
            highlight={filters.highlight}
          />
        ))}

        {lines.length > 0 && filters.shown.length === 0 ? (
          <LogLinesNoMatch />
        ) : null}

        {status === "connecting" && !output ? (
          <p className="text-[11px] text-zinc-500">{t("connecting")}</p>
        ) : null}

        {status === "reattaching" ? (
          <p className="mt-1 text-[11px] text-[var(--warning)]">
            {t("reattaching")}
          </p>
        ) : null}

        {(status === "live" || busy) && output === "" && !failure ? (
          <p className="mt-1 text-[11px] text-zinc-500">{t("noOutput")}</p>
        ) : null}

        {failure ? (
          <p className="mt-1 text-[11px] text-destructive">
            {t(`failure.${failure}`)}
          </p>
        ) : null}

        {(status === "error" || status === "ended") &&
        output === "" &&
        !failure ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <PlugZap className="size-5 text-zinc-500" />
            <p className="max-w-100 text-[11px] text-zinc-500">
              {t("couldNotOpen")}
            </p>
          </div>
        ) : null}
      </LogLines>
    </div>
  );
}
