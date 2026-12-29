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
  closeStreamSession,
  onServerBack,
} from "@/components/apps/stream-session";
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
import { mergeLogBurst } from "@/lib/logs/merge";
import { nextReattach, nextReopen } from "@/lib/logs/reattach";
import { splitTimestamp } from "@/lib/logs/window";
import {
  advanceParse,
  capText,
  emptyParse,
  type ParseState,
} from "@/lib/logs/incremental-parse";
import { useFormats } from "@/lib/i18n/format";
import { detectLogLevel, isLogContinuation } from "@/lib/logs/log-level-detect";
import { DEFAULT_LOG_RANGE_DAYS, type LogLevel } from "@/lib/types/deployment";
import { cn } from "@/lib/utils";
import { Pulse } from "@/components/motion/pulse";

type Status = "connecting" | "live" | "reattaching" | "ended" | "error";

// A failure reason from the stream, to its key under app.logs.failure.
const FAILURE_KEY = {
  unreachable: "unreachable",
  "not-found": "notFound",
  denied: "denied",
  forbidden: "forbidden",
  replaced: "replaced",
  failed: "failed",
} as const;
type FailureKey = (typeof FAILURE_KEY)[keyof typeof FAILURE_KEY];

const REPLAY_WINDOW_MS = 3_000;
const MAX_BUFFER_CHARS = 512_000;
const MAX_RENDER_LINES = 5_000;
const MAX_DETECT_CHARS = 2_000;

function classifyLine(raw: string, prev: LogLevel): ParsedLine {
  const { ts, rest: text } = splitTimestamp(raw);
  const sample =
    text.length > MAX_DETECT_CHARS ? text.slice(0, MAX_DETECT_CHARS) : text;
  const plain = stripAnsi(sample);
  if (prev !== "info" && isLogContinuation(plain))
    return { level: prev, text, ts };
  return { level: detectLogLevel(plain), text, ts };
}

interface ParsedLine {
  level: LogLevel;
  text: string;
  ts: string | null;
}

function StreamStatus({ status }: { status: Status }) {
  const t = useTranslations("app.logs.stream");
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-[11px]",
        status === "live"
          ? "text-[var(--success)]"
          : status === "error"
            ? "text-destructive"
            : status === "reattaching"
              ? "text-[var(--warning)]"
              : "text-muted-foreground",
      )}
    >
      <Pulse active={status === "live" || status === "reattaching"}>
        <span
          className={cn(
            "size-1.5 rounded-full",
            status === "live"
              ? "bg-[var(--success)]"
              : status === "error"
                ? "bg-destructive"
                : status === "reattaching"
                  ? "bg-[var(--warning)]"
                  : "bg-ring",
          )}
        />
      </Pulse>
      {t(status)}
    </span>
  );
}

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
  const [status, setStatus] = React.useState<Status>("connecting");
  const statusRef = React.useRef(status);
  React.useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const [timeline, setTimeline] = React.useState<LogTimeline>(() =>
    defaultTimeline(logMaxDays),
  );
  const [failure, setFailure] = React.useState<FailureKey | null>(null);
  const [output, setOutput] = React.useState("");
  const [lines, setLines] = React.useState<ParsedLine[]>([]);
  const [follow, setFollow] = React.useState(true);
  const sessionId = React.useRef<string | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const programmaticScroll = React.useRef(false);
  const [attempt, setAttempt] = React.useState(0);

  const outputRef = React.useRef("");
  const replayBaseRef = React.useRef<string | null>(null);
  const replayBurstRef = React.useRef("");
  const replayUntilRef = React.useRef(0);
  const parseRef = React.useRef<ParseState<ParsedLine>>(emptyParse());

  const publishLines = React.useCallback((dropped = 0) => {
    const next = advanceParse(
      parseRef.current,
      outputRef.current,
      dropped,
      (raw, prev) => classifyLine(raw, prev?.level ?? "info"),
      MAX_RENDER_LINES,
    );
    parseRef.current = next;
    const { text, parsedTo: from, lines: acc } = next;
    if (!text) {
      setLines([]);
      return;
    }
    const partial = text.slice(from);
    const tailLevel: LogLevel = acc.length
      ? acc[acc.length - 1]!.level
      : "info";
    setLines(partial ? [...acc, classifyLine(partial, tailLevel)] : [...acc]);
  }, []);
  const reattachCount = React.useRef(0);
  const liveSince = React.useRef(0);

  const liveState = runtime?.containers.find((c) => c.name === active.name);
  const comingBack =
    !!runtime &&
    !runtime.unreachable &&
    (liveState?.state === "restarting" ||
      runtime.restarting > 0 ||
      !!liveState?.running);
  const comingBackRef = React.useRef(comingBack);
  React.useEffect(() => {
    comingBackRef.current = comingBack;
  }, [comingBack]);

  const base = apiBase ?? `/api/apps/${encodeURIComponent(appId)}/logs`;

  const windowKeyRef = React.useRef<string | null>(null);

  const f = useFormats();
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (!timeline.timestamps || timeline.format !== "relative") return;
    const t = setInterval(tick, 10_000);
    return () => clearInterval(t);
  }, [timeline.timestamps, timeline.format]);

  React.useEffect(() => {
    const windowKey = `${active.name}:${supportsTimeline}:${timeline.sinceMinutes}:${timeline.timestamps}`;

    const previous = windowKeyRef.current;
    windowKeyRef.current = windowKey;
    if (previous !== null && previous !== windowKey) {
      outputRef.current = "";
      setOutput("");
      publishLines();
      replayBaseRef.current = null;
      replayBurstRef.current = "";
    }

    const params = new URLSearchParams({ container: active.name });
    if (supportsTimeline) {
      params.set("sinceMinutes", String(timeline.sinceMinutes));
      if (timeline.timestamps) params.set("timestamps", "1");
    }
    const url = `${base}?${params.toString()}`;
    const es = new EventSource(url);
    let reattachTimer: ReturnType<typeof setTimeout> | undefined;
    let cut = false;

    if (outputRef.current) {
      replayBaseRef.current = outputRef.current;
      replayBurstRef.current = "";
    }

    const appendChunk = (text: string) => {
      const replaying =
        replayBaseRef.current !== null && Date.now() < replayUntilRef.current;
      if (replaying) {
        replayBurstRef.current += text;
        outputRef.current = mergeLogBurst(
          replayBaseRef.current!,
          replayBurstRef.current,
        );
        if (replayBurstRef.current.length > MAX_BUFFER_CHARS) {
          replayBaseRef.current = null;
          replayBurstRef.current = "";
        }
      } else {
        replayBaseRef.current = null;
        replayBurstRef.current = "";
        outputRef.current += text;
      }
      const uncapped = outputRef.current;
      outputRef.current = capText(uncapped, MAX_BUFFER_CHARS);
      setOutput(outputRef.current);
      publishLines(uncapped.length - outputRef.current.length);
    };

    es.addEventListener("session", (e) => {
      sessionId.current = JSON.parse((e as MessageEvent).data);
      liveSince.current = Date.now();
      // From here, not from the request: a panel that just came back answers late.
      replayUntilRef.current = Date.now() + REPLAY_WINDOW_MS;
      setStatus("live");
      setFailure(null);
    });
    es.addEventListener("data", (e) => {
      appendChunk(JSON.parse((e as MessageEvent).data) as string);
    });

    es.addEventListener("failure", (e) => {
      const reason = JSON.parse((e as MessageEvent).data) as string;
      setFailure(
        FAILURE_KEY[reason as keyof typeof FAILURE_KEY] ?? FAILURE_KEY.failed,
      );
      setStatus("error");
      es.close();
    });

    const detached = () => {
      const held = Date.now() - liveSince.current;
      liveSince.current = Date.now();
      const next = comingBackRef.current
        ? nextReattach(reattachCount.current, held)
        : cut
          ? nextReopen(reattachCount.current, held)
          : null;
      if (!next) return setStatus(cut ? "error" : "ended");
      reattachCount.current = next.tries;
      // The App stopping says so until it is back; a cut line only reconnects.
      const lineOnly = cut && statusRef.current !== "reattaching";
      setStatus(lineOnly ? "connecting" : "reattaching");
      reattachTimer = setTimeout(
        () => setAttempt((n) => n + 1),
        Math.max(next.waitMs, cut ? 2_000 : 0),
      );
    };

    es.addEventListener("exit", () => {
      es.close();
      detached();
    });

    es.onerror = () => {
      es.close();
      cut = true;
      const neverOpened =
        statusRef.current === "connecting" && reattachCount.current === 0;
      if (neverOpened) setStatus("error");
      else detached();
    };

    const stopWaiting = onServerBack(() => {
      reattachCount.current = 1;
      setStatus("connecting");
      setAttempt((n) => n + 1);
    });

    return () => {
      stopWaiting();
      clearTimeout(reattachTimer);
      es.close();
      if (sessionId.current) closeStreamSession(base, sessionId.current);
      sessionId.current = null;
    };
  }, [
    base,
    active.name,
    attempt,
    publishLines,
    supportsTimeline,
    timeline.sinceMinutes,
    timeline.timestamps,
  ]);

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

  function resetStream() {
    setOutput("");
    outputRef.current = "";
    publishLines();
    replayBaseRef.current = null;
    replayBurstRef.current = "";
    reattachCount.current = 0;
    sessionId.current = null;
    setFailure(null);
    setStatus("connecting");
    setFollow(true);
  }

  function switchInstance(name: string) {
    if (name === active.name) return;
    resetStream();
    setPicked(name);
    setAttempt((n) => n + 1);
  }

  function reconnect() {
    resetStream();
    setAttempt((n) => n + 1);
  }

  function clear() {
    setOutput("");
    outputRef.current = "";
    publishLines();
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
