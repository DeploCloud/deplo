"use client";

import { isPublicPath, loginPath } from "../team-path";

const CONFIRM_AFTER_MS = 1_500;

let inFlight: Promise<void> | null = null;
let left = false;

async function signedOut(): Promise<boolean> {
  try {
    const res = await fetch("/api/session", { cache: "no-store" });
    return res.ok && (await res.json()).signedIn === false;
  } catch {
    return false;
  }
}

/** Asks the panel if this browser is still signed in, and goes to the sign-in page when it is not. */
export function checkSignedIn(): Promise<void> {
  if (left || isPublicPath(location.pathname)) return Promise.resolve();
  inFlight ??= (async () => {
    try {
      if (!(await signedOut())) return;
      // Turning on two-factor swaps the session: a question sent just before it reads as signed out.
      await new Promise((resolve) => setTimeout(resolve, CONFIRM_AFTER_MS));
      if (!(await signedOut()) || isPublicPath(location.pathname)) return;
      // Asked once: "Stay" on unsaved changes keeps the page.
      left = true;
      location.replace(loginPath(location.pathname + location.search));
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function __resetSignedOutForTests(): void {
  left = false;
}
