"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion } from "motion/react";
import { RefreshCw, Wifi, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePoll } from "@/components/shared/use-poll";
import {
  checkServerConnection,
  getServerConnectionSnapshot,
  probeServerReachable,
  resumeServerConnection,
  subscribeServerConnection,
} from "@/lib/server-connection";
import { checkSignedIn } from "@/lib/auth/signed-out";
import { Spinner } from "@/components/ui/spinner";
import { FloatingPill } from "@/components/shared/floating-bar";

const HEARTBEAT_INTERVAL_MS = 10_000;
const SIGNED_IN_INTERVAL_MS = 30_000;

export function ServerConnectionGuard() {
  const state = React.useSyncExternalStore(
    subscribeServerConnection,
    getServerConnectionSnapshot,
    () => "connected" as const,
  );
  const disconnected = state === "disconnected";

  // A phone cuts the network of an app in the background; coming back re-checks at once.
  usePoll(() => checkServerConnection(), HEARTBEAT_INTERVAL_MS, {
    enabled: !disconnected,
    immediate: false,
  });
  usePoll(() => checkSignedIn(), SIGNED_IN_INTERVAL_MS, {
    enabled: !disconnected,
    immediate: false,
    focus: true,
  });
  React.useEffect(() => {
    if (disconnected) return;
    const onOffline = () => void checkServerConnection();
    window.addEventListener("offline", onOffline);
    return () => window.removeEventListener("offline", onOffline);
  }, [disconnected]);

  return (
    <AnimatePresence>
      {disconnected && <DisconnectedNotification key="disconnected" />}
    </AnimatePresence>
  );
}

const RECONNECT_BASE_DELAY_MS = 2_000;
const RECONNECT_MAX_DELAY_MS = 30_000;
const RECONNECT_BACKOFF = 1.7;
const RESTORED_RELOAD_DELAY_MS = 900;

// The browser asks before dropping unsaved changes, and "Stay" cancels the reload.
function reloadPage(): void {
  window.location.reload();
  window.setTimeout(resumeServerConnection, 2_000);
}

type ReconnectPhase = "reconnecting" | "restored";

function useAutoReconnect(): {
  phase: ReconnectPhase;
  checking: boolean;
  cycleKey: number;
  cycleMs: number;
  retryNow: () => void;
} {
  const [phase, setPhase] = React.useState<ReconnectPhase>("reconnecting");
  const [checking, setChecking] = React.useState(false);
  const [cycle, setCycle] = React.useState({
    key: 0,
    ms: RECONNECT_BASE_DELAY_MS,
  });

  const retryNowRef = React.useRef<() => void>(() => {});
  const retryNow = React.useCallback(() => retryNowRef.current(), []);

  React.useEffect(() => {
    let delay = RECONNECT_BASE_DELAY_MS;
    let attemptTimer: number | null = null;
    let reloadTimer: number | null = null;
    let checkingNow = false;
    let stopped = false;

    const scheduleNext = (ms: number) => {
      if (attemptTimer !== null) window.clearTimeout(attemptTimer);
      if (stopped) return;
      setCycle((c) => ({ key: c.key + 1, ms }));
      attemptTimer = window.setTimeout(() => void attempt(), ms);
    };

    const attempt = async () => {
      if (stopped || checkingNow) return;
      checkingNow = true;
      if (attemptTimer !== null) window.clearTimeout(attemptTimer);
      attemptTimer = null;
      setChecking(true);
      const reachable = await probeServerReachable();
      checkingNow = false;
      if (stopped) return;
      setChecking(false);
      if (reachable) {
        stopped = true;
        setPhase("restored");
        reloadTimer = window.setTimeout(reloadPage, RESTORED_RELOAD_DELAY_MS);
        return;
      }
      delay = Math.min(
        Math.round(delay * RECONNECT_BACKOFF),
        RECONNECT_MAX_DELAY_MS,
      );
      scheduleNext(delay);
    };

    retryNowRef.current = () => {
      if (!stopped && !checkingNow) {
        delay = RECONNECT_BASE_DELAY_MS;
        void attempt();
      }
    };

    const onOnline = () => retryNowRef.current();
    const onVisible = () => {
      if (!document.hidden) retryNowRef.current();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);

    scheduleNext(delay);

    return () => {
      stopped = true;
      if (attemptTimer !== null) window.clearTimeout(attemptTimer);
      if (reloadTimer !== null) window.clearTimeout(reloadTimer);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return { phase, checking, cycleKey: cycle.key, cycleMs: cycle.ms, retryNow };
}

const NAV_BLOCK_TOAST_ID = "deplo-nav-paused";

function useBlockNavigationWhileDisconnected(active: boolean): void {
  const t = useTranslations("shell.connection");
  React.useEffect(() => {
    if (!active) return;

    const notePaused = () =>
      toast(t("paused"), {
        id: NAV_BLOCK_TOAST_ID,
        description: t("pausedHint"),
      });

    const isInternalNavClick = (e: MouseEvent): boolean => {
      if ((e.button !== 0 && e.button !== 1) || e.defaultPrevented)
        return false;
      const target = e.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return false;
      if (anchor.hasAttribute("download")) return false;

      const href = anchor.getAttribute("href") ?? "";
      if (href.startsWith("#") || /^(mailto:|tel:|blob:|data:)/i.test(href))
        return false;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return false;
      }
      if (url.origin !== window.location.origin) return false;
      if (url.href === window.location.href) return false;
      return true;
    };

    const onClickCapture = (e: MouseEvent) => {
      if (!isInternalNavClick(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      notePaused();
    };

    const pin = () => {
      try {
        window.history.pushState(null, "", window.location.href);
      } catch {}
    };
    const onPopState = () => {
      pin();
      notePaused();
    };

    document.addEventListener("click", onClickCapture, true);
    document.addEventListener("auxclick", onClickCapture, true);
    window.addEventListener("popstate", onPopState);
    pin();

    return () => {
      document.removeEventListener("click", onClickCapture, true);
      document.removeEventListener("auxclick", onClickCapture, true);
      window.removeEventListener("popstate", onPopState);
    };
  }, [active, t]);
}

function DisconnectedNotification() {
  const t = useTranslations("shell.connection");
  const { phase, checking, cycleKey, cycleMs, retryNow } = useAutoReconnect();
  const restored = phase === "restored";

  useBlockNavigationWhileDisconnected(!restored);

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[2147483647] flex justify-center px-4">
      <FloatingPill
        role="status"
        aria-live="polite"
        aria-labelledby="server-connection-lost-title"
      >
        {restored ? (
          <Wifi className="size-4 shrink-0 text-[var(--success)]" />
        ) : (
          <WifiOff className="size-4 shrink-0 text-destructive" />
        )}
        <span
          id="server-connection-lost-title"
          className="ml-1.5 text-sm font-medium whitespace-nowrap"
        >
          {restored ? t("restored") : t("lost")}
        </span>
        <span className="hidden text-sm whitespace-nowrap text-muted-foreground sm:inline">
          {restored ? t("reloadingNote") : t("pausedNote")}
        </span>
        <span className="mx-1.5 h-5 w-px bg-border" />
        <Button
          size="sm"
          variant="secondary"
          className="relative overflow-hidden rounded-full"
          onClick={() => (restored ? reloadPage() : retryNow())}
        >
          {!restored && !checking && (
            <motion.span
              key={cycleKey}
              aria-hidden
              className="absolute inset-0 origin-left bg-[color-mix(in_srgb,var(--foreground)_12%,var(--secondary))] motion-reduce:hidden"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: cycleMs / 1000, ease: "linear" }}
            />
          )}
          <span className="relative z-10 inline-flex items-center gap-2">
            {restored ? (
              <>
                <Spinner className="" />
                {t("reloading")}
              </>
            ) : checking ? (
              <>
                <Spinner className="" />
                {t("checking")}
              </>
            ) : (
              <>
                <RefreshCw />
                {t("retry")}
              </>
            )}
          </span>
        </Button>
      </FloatingPill>
    </div>,
    document.body,
  );
}
