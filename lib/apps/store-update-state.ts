import type { StoreApp, StoreAppNext } from "@/lib/data/app-store/read";

type StoreLine =
  | "running"
  | "goingBack"
  | "stuck"
  | "failed"
  | "needsYou"
  | "security"
  | "available";

/** Its data is still to be put back, and its copy is there to do it. */
export const isStuck = (last: StoreApp["last"]) =>
  last?.status === "failed" && last.phase === "restoring" && last.canGoBack;

/** What the App's own page says of its updates: nothing while there is nothing to do. */
export function storeUpdateLine({
  next,
  last,
}: Pick<StoreApp, "next" | "last">): StoreLine | null {
  if (last?.status === "running")
    return last.phase === "restoring" ? "goingBack" : "running";
  if (isStuck(last)) return "stuck";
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
  app: { autoUpdate: boolean; running: boolean; copiesAll: boolean },
  now: number,
): "needsYou" | "off" | "outside" | "held" | "stopped" | "soon" | "from" {
  if (next.needsYou) return "needsYou";
  if (next.autoFrom === null)
    return !app.autoUpdate ? "off" : app.copiesAll ? "held" : "outside";
  if (!app.running) return "stopped";
  return Date.parse(next.autoFrom) <= now ? "soon" : "from";
}
