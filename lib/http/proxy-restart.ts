import type { ActionResult } from "../result";

/** Restarting the proxy can cut off the very answer that says it went well: once the panel is back, `check` tells. */
export async function tookDespiteRestart(
  res: ActionResult<unknown>,
  check: () => Promise<boolean>,
  waitMs = 2000,
): Promise<boolean> {
  if (res.ok) return true;
  for (let tries = 15; res.lost && tries > 0; tries--) {
    await new Promise((r) => setTimeout(r, waitMs));
    if (await check()) return true;
  }
  return false;
}
