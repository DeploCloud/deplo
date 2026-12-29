import { mapLimit } from "@/lib/utils";

const CHECKS_AT_ONCE = 3;

/** Checks every domain, three at a time; `check` answers the new status, or null when it could not be read. */
export async function checkDomains<D extends { status: string }>(
  domains: D[],
  check: (domain: D) => Promise<string | null>,
  onChange: (domain: D, status: string) => void,
  signal: AbortSignal,
): Promise<{ changed: boolean; allFailed: boolean }> {
  let changed = false;
  let failures = 0;
  await mapLimit(domains, CHECKS_AT_ONCE, async (d) => {
    if (signal.aborted) return;
    const status = await check(d);
    if (signal.aborted) return;
    if (status === null) failures++;
    else if (status !== d.status) {
      changed = true;
      onChange(d, status);
    }
  });
  return { changed, allFailed: failures > 0 && failures === domains.length };
}
