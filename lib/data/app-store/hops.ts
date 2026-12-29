import "server-only";

import {
  getStoreRelease,
  runsStoreRelease,
  storeReleaseNumbers,
  type StoreRelease,
} from "../../templates/releases";

/** How long a release is out before Deplo installs it by itself; a security one does not wait. */
export const MATURITY_MS = 3 * 24 * 60 * 60 * 1000;

interface Installed {
  templateSlug: string;
  variantSlug: string;
  release: number;
}

/** The releases above the installed one, in order: a gap, or one this Deplo is too old for, ends them. */
export async function releasesAbove(at: Installed): Promise<StoreRelease[]> {
  const { templateSlug: t, variantSlug: v } = at;
  const known = new Set(await storeReleaseNumbers(t, v));
  const above: StoreRelease[] = [];
  for (let n = at.release + 1; known.has(n); n++) {
    if (!(await runsStoreRelease(t, v, n))) break;
    above.push(await getStoreRelease(t, v, n));
  }
  return above;
}

export const NEXT_BLOCKED = ["silent", "needs_newer_deplo", "missing"] as const;
/** Why nothing is on offer though the App may not be up to date; a release missing between two is never jumped over. */
export type NextBlocked = (typeof NEXT_BLOCKED)[number];

export async function nextBlocked(at: Installed): Promise<NextBlocked | null> {
  const { templateSlug: t, variantSlug: v } = at;
  const next = at.release + 1;
  const known = await storeReleaseNumbers(t, v);
  if (known.includes(next))
    return (await runsStoreRelease(t, v, next)) ? null : "needs_newer_deplo";
  return known.some((n) => n > next) ? "missing" : null;
}

// One that failed here or was undone may be passed over, unless its steps or its message make it one nobody may skip.
const passable = (r: StoreRelease, held: number | null) =>
  held !== null &&
  r.release <= held &&
  r.auto &&
  r.steps.before.length + r.steps.after.length === 0;

/** The release the next update installs: the very next one, as only that step was tried before it was published. */
export function nextHop(
  above: readonly StoreRelease[],
  heldRelease: number | null,
): StoreRelease | null {
  const past = above.find((r) => !passable(r, heldRelease));
  return (past?.auto ? past : above[0]) ?? null;
}

/** From when Deplo may install the next release by itself: at once when it, or one after it, fixes a flaw. */
export function matureAt(
  next: StoreRelease,
  above: readonly StoreRelease[],
): number {
  const from = above.indexOf(next);
  const stop = above.findIndex((r, i) => i >= from && !r.auto);
  const urgent = above
    .slice(from, stop === -1 ? undefined : stop)
    .some((r) => r.security);
  return Date.parse(next.publishedAt) + (urgent ? 0 : MATURITY_MS);
}

/** The release Deplo may install by itself now, or null. */
export function nextAutomaticHop(
  above: readonly StoreRelease[],
  heldRelease: number | null,
  now: number = Date.now(),
): StoreRelease | null {
  const next = nextHop(above, heldRelease);
  return next?.auto &&
    next.release > (heldRelease ?? 0) &&
    matureAt(next, above) <= now
    ? next
    : null;
}
