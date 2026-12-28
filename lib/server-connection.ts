"use client";

import { clientText } from "@/lib/i18n/client-text";

export type ServerConnectionState = "connected" | "disconnected";

export class ServerUnreachableError extends Error {
  constructor(message: string = clientText("serverUnreachable")) {
    super(message);
    this.name = "ServerUnreachableError";
  }
}

const PING_TIMEOUT_MS = 5_000;
const RETRY_DELAY_MS = 1_500;

let state: ServerConnectionState = "connected";
let inFlightCheck: Promise<void> | null = null;
let recheckAfterInFlight = false;
const listeners = new Set<() => void>();

export function subscribeServerConnection(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getServerConnectionSnapshot(): ServerConnectionState {
  return state;
}

export function isServerDisconnected(): boolean {
  return state === "disconnected";
}

async function ping(): Promise<boolean> {
  try {
    const res = await fetch("/api/health", {
      cache: "no-store",
      credentials: "same-origin",
      // An answer from another address is not this panel back: a takeover moves it while this page is open.
      redirect: "error",
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

let leaving = false;

/** This panel is being removed on purpose: losing it is the end of the job, not something to reconnect to. */
export function expectServerToLeave(): void {
  leaving = true;
}

export function isServerLeaving(): boolean {
  return leaving;
}

function markDisconnected(): void {
  if (state === "disconnected") return;
  state = "disconnected";
  for (const listener of listeners) listener();
}

/** The panel is back and this tab was not reloaded (unsaved changes kept it open): let it work again. */
export function resumeServerConnection(): void {
  if (state === "connected") return;
  state = "connected";
  for (const listener of listeners) listener();
}

export function checkServerConnection(): Promise<void> {
  if (state === "disconnected") return Promise.resolve();
  inFlightCheck ??= (async () => {
    try {
      if (await ping()) return;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      if (await ping()) return;
      markDisconnected();
    } finally {
      inFlightCheck = null;
      if (recheckAfterInFlight) {
        recheckAfterInFlight = false;
        if (state === "connected") void checkServerConnection();
      }
    }
  })();
  return inFlightCheck;
}

export function probeServerReachable(): Promise<boolean> {
  return ping();
}

export function reportServerUnreachable(): void {
  if (inFlightCheck) {
    recheckAfterInFlight = true;
    return;
  }
  void checkServerConnection();
}

export async function __resetServerConnectionForTests(): Promise<void> {
  while (inFlightCheck) await inFlightCheck;
  state = "connected";
  inFlightCheck = null;
  recheckAfterInFlight = false;
  leaving = false;
  listeners.clear();
}
