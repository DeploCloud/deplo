"use client";

import * as React from "react";
import {
  closeStreamSession,
  onServerBack,
} from "@/components/apps/stream-session";
import { type LogTimeline } from "@/components/logs/timeline-menu";
import type { AppRuntimeView } from "@/components/apps/use-app-runtime";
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
import { detectLogLevel, isLogContinuation } from "@/lib/logs/log-level-detect";
import { type LogLevel } from "@/lib/types/deployment";
import { type Status } from "./log-stream-status";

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

/** One container's live output, reattached when the container or the line comes back. */
export function useLogStream({
  base,
  container,
  runtime,
  timeline,
  supportsTimeline,
}: {
  base: string;
  container: string;
  runtime?: AppRuntimeView | null;
  timeline: LogTimeline;
  supportsTimeline: boolean;
}) {
  const [status, setStatus] = React.useState<Status>("connecting");
  const statusRef = React.useRef(status);
  React.useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const [failure, setFailure] = React.useState<FailureKey | null>(null);
  const [output, setOutput] = React.useState("");
  const [lines, setLines] = React.useState<ParsedLine[]>([]);
  const sessionId = React.useRef<string | null>(null);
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

  const liveState = runtime?.containers.find((c) => c.name === container);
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

  const windowKeyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    const windowKey = `${container}:${supportsTimeline}:${timeline.sinceMinutes}:${timeline.timestamps}`;

    const previous = windowKeyRef.current;
    windowKeyRef.current = windowKey;
    if (previous !== null && previous !== windowKey) {
      outputRef.current = "";
      setOutput("");
      publishLines();
      replayBaseRef.current = null;
      replayBurstRef.current = "";
    }

    const params = new URLSearchParams({ container: container });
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
    container,
    attempt,
    publishLines,
    supportsTimeline,
    timeline.sinceMinutes,
    timeline.timestamps,
  ]);

  function clear() {
    setOutput("");
    outputRef.current = "";
    publishLines();
  }

  function reopen() {
    clear();
    replayBaseRef.current = null;
    replayBurstRef.current = "";
    reattachCount.current = 0;
    sessionId.current = null;
    setFailure(null);
    setStatus("connecting");
    setAttempt((n) => n + 1);
  }

  return { status, failure, output, lines, reopen, clear };
}
