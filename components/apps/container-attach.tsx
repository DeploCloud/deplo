"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { XtermView, type XtermApi } from "@/components/apps/xterm-lazy";
import type { ConsoleControls } from "@/components/console/console-controls";
import {
  closeStreamSession,
  onServerBack,
  orderedInput,
} from "@/components/apps/stream-session";
import { nextReopen } from "@/lib/logs/reattach";

export type AttachStatus = "connecting" | "live" | "ended" | "error";

export function ContainerAttach({
  appId,
  containerName,
  openStdin,
  apiBase,
  onStatus,
  onControls,
}: {
  appId: string;
  containerName: string;
  openStdin: boolean;
  apiBase?: string;
  onStatus?: (status: AttachStatus) => void;
  onControls?: (controls: ConsoleControls) => void;
}) {
  const t = useTranslations("app.console.attach");
  const [status, setStatus] = React.useState<AttachStatus>("connecting");
  const [ready, setReady] = React.useState(false);
  const term = React.useRef<XtermApi | null>(null);
  const size = React.useRef({ cols: 80, rows: 24 });
  const sessionId = React.useRef<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const reopens = React.useRef(0);

  const base = apiBase ?? `/api/apps/${encodeURIComponent(appId)}/attach`;

  const post = React.useCallback(
    async (
      payload: { data: string } | { resize: { cols: number; rows: number } },
    ) => {
      const id = sessionId.current;
      if (!id) return;
      const res = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: id, ...payload }),
      }).catch(() => null);
      // Access lost or session gone: the keys went nowhere, so show Reattach.
      if (
        (res?.status === 403 || res?.status === 404) &&
        sessionId.current === id
      )
        setStatus("ended");
    },
    [base],
  );

  React.useEffect(() => {
    if (!ready) return;
    const { cols, rows } = size.current;
    const url = `${base}?container=${encodeURIComponent(
      containerName,
    )}&cols=${cols}&rows=${rows}`;
    const es = new EventSource(url);
    let openedAt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;

    // Not "open": that name collides with the reserved EventSource event.
    es.addEventListener("session", (e) => {
      sessionId.current = JSON.parse((e as MessageEvent).data);
      openedAt = Date.now();
      setStatus("live");
      if (reopens.current === 0) term.current?.focus();
    });
    es.addEventListener("data", (e) => {
      term.current?.write(JSON.parse((e as MessageEvent).data));
    });
    es.addEventListener("exit", () => {
      setStatus("ended");
      es.close();
    });
    es.onerror = () => {
      es.close();
      const next =
        openedAt || reopens.current
          ? nextReopen(reopens.current, openedAt ? Date.now() - openedAt : 0)
          : null;
      if (!next) return setStatus(openedAt ? "ended" : "error");
      reopens.current = next.tries;
      setStatus("connecting");
      retry = setTimeout(() => setAttempt((n) => n + 1), next.waitMs);
    };
    // The screen stays as it is: attaching never repeats what was already shown.
    const stopWaiting = onServerBack(() => {
      reopens.current = 1;
      setStatus("connecting");
      setAttempt((n) => n + 1);
    });

    return () => {
      stopWaiting();
      clearTimeout(retry);
      es.close();
      if (sessionId.current) closeStreamSession(base, sessionId.current);
      sessionId.current = null;
    };
  }, [ready, base, containerName, attempt]);

  const onStatusRef = React.useRef(onStatus);
  const onControlsRef = React.useRef(onControls);
  React.useEffect(() => {
    onStatusRef.current = onStatus;
    onControlsRef.current = onControls;
  });

  React.useEffect(() => {
    onStatusRef.current?.(status);
  }, [status]);

  const onReady = React.useCallback((api: XtermApi) => {
    term.current = api;
    size.current = api.fit();
    setReady(true);
    onControlsRef.current?.({
      clear: () => api.reset(),
      text: () => api.getText(),
    });
  }, []);

  const sendInput = React.useRef<((data: string) => void) | null>(null);
  React.useEffect(() => {
    sendInput.current = orderedInput((data) => post({ data }));
  }, [post]);
  const onData = React.useCallback(
    (d: string) => {
      if (openStdin) sendInput.current?.(d);
    },
    [openStdin],
  );

  const onResize = React.useCallback(
    (cols: number, rows: number) => {
      size.current = { cols, rows };
      void post({ resize: { cols, rows } });
    },
    [post],
  );

  function reattach() {
    term.current?.reset();
    sessionId.current = null;
    reopens.current = 0;
    setStatus("connecting");
    setAttempt((n) => n + 1);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {status === "live" && !openStdin ? (
        <div className="flex items-center gap-2 border-b border-[var(--warning)]/30 bg-[var(--warning)]/10 px-3 py-2">
          <TriangleAlert className="size-4 shrink-0 text-[var(--warning)]" />
          <p className="text-xs">{t("noStdin")}</p>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 bg-terminal p-2">
        <XtermView
          readOnly={!openStdin}
          onReady={onReady}
          onData={onData}
          onResize={onResize}
          className="h-full w-full"
        />
      </div>

      {status === "ended" || status === "error" ? (
        <div className="flex items-center gap-2 border-t border-border bg-surface px-3 py-2">
          <span className="text-[11px] text-muted-foreground">
            {status === "error" ? t("failed") : t("detached")}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={reattach}
            className="ml-auto"
          >
            <RotateCcw className="size-4" />
            {t("reattach")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
