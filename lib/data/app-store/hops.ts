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

/** The release the App needs next is missing from the App Store, though later ones are there: never jumped over. */
export async function nextIsMissing(at: Installed): Promise<boolean> {
  const known = await storeReleaseNumbers(at.templateSlug, at.variantSlug);
  return (
    !known.includes(at.release + 1) && known.some((n) => n > at.release + 1)
  );
}

// Its steps, or its message, make a release one nobody may skip.
const cannotBeSkipped = (r: StoreRelease) =>
  !r.auto || r.steps.before.length > 0 || r.steps.after.length > 0;

/** The release the next update installs: the first that cannot be skipped, else the newest. */
export function nextHop(above: readonly StoreRelease[]): StoreRelease | null {
  return above.find(cannotBeSkipped) ?? above.at(-1) ?? null;
}

export function matureAt(r: StoreRelease): number {
  return Date.parse(r.publishedAt) + (r.security ? 0 : MATURITY_MS);
}

/** The release Deplo may install by itself now, or null. */
export function nextAutomaticHop(
  above: readonly StoreRelease[],
  heldRelease: number | null,
  now: number = Date.now(),
): StoreRelease | null {
  const stop = above.findIndex(cannotBeSkipped);
  const reachable = stop === -1 ? above : above.slice(0, stop + 1);
  return (
    reachable.findLast(
      (r) => r.auto && r.release !== heldRelease && matureAt(r) <= now,
    ) ?? null
  );
}
