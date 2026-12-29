import type { StoreApp, StoreAppNext } from "@/lib/data/app-store/read";

type StoreLine =
  | "running"
  | "goingBack"
  | "stuck"
  | "failed"
  | "needsYou"
  | "security"
  | "available";

/** What the App's own page says of its updates: nothing while there is nothing to do. */
export function storeUpdateLine({
  next,
  last,
}: Pick<StoreApp, "next" | "last">): StoreLine | null {
  if (last?.status === "running")
    return last.phase === "restoring" ? "goingBack" : "running";
  if (last?.status === "failed" && last.phase === "restoring") return "stuck";
  if (!next || next.autoFrom !== null) return null;
  const tried = last?.toVersion === next.version;
  if (tried && last?.status === "failed") return "failed";
  // Whoever went back from this version knows it is there.
  if (tried && last?.status === "undone") return null;
  if (next.needsYou) return "needsYou";
  return next.security ? "security" : "available";
}

/** When the next version arrives; a key under appSettings.updates.when. */
export function nextArrives(
  next: Pick<StoreAppNext, "autoFrom" | "needsYou">,
  app: { autoUpdate: boolean; running: boolean },
  now: number,
): "needsYou" | "off" | "held" | "stopped" | "soon" | "from" {
  if (next.needsYou) return "needsYou";
  if (next.autoFrom === null) return app.autoUpdate ? "held" : "off";
  if (!app.running) return "stopped";
  return Date.parse(next.autoFrom) <= now ? "soon" : "from";
}
