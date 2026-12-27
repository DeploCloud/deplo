import { gqlAction } from "@/lib/graphql-client";
import type { ActionResult } from "@/lib/result";
import type { DestinationStatus } from "@/lib/types/backup";

export interface DestinationProbe {
  id: string;
  status: DestinationStatus;
  lastTestError: string | null;
  lastTestAt: string | null;
  freeBytes: number | null;
  totalBytes: number | null;
}

// The page's own row wins once it holds a later test than the probe's.
export function withProbe<T extends { lastTestAt: string | null }>(
  dest: T,
  probe: Omit<DestinationProbe, "id"> | undefined,
): T {
  const at = (iso: string | null) => (iso ? Date.parse(iso) : 0);
  return probe && at(probe.lastTestAt) >= at(dest.lastTestAt)
    ? { ...dest, ...probe }
    : dest;
}

/** The first problem of several requests: one that was refused, or one whose answer says it failed. */
export function firstProblem<T>(
  results: ActionResult<T>[],
  problemIn: (data: T | undefined) => string | null,
): string | null {
  for (const r of results) {
    const problem = r.ok ? problemIn(r.data) : r.error;
    if (problem) return problem;
  }
  return null;
}

const PROBE_MIN_INTERVAL_MS = 30_000;

let lastProbeAt = 0;
let probeInFlight = false;

export async function probeDestinations(): Promise<DestinationProbe[] | null> {
  if (probeInFlight) return null;
  if (Date.now() - lastProbeAt < PROBE_MIN_INTERVAL_MS) return null;
  probeInFlight = true;
  try {
    const res = await gqlAction<
      { testDestinations: DestinationProbe[] },
      DestinationProbe[]
    >(
      `mutation {
        testDestinations {
          id
          status
          lastTestError
          lastTestAt
          freeBytes
          totalBytes
        }
      }`,
      {},
      (d) => d.testDestinations,
    );
    return res.ok ? (res.data ?? null) : null;
  } finally {
    probeInFlight = false;
    lastProbeAt = Date.now();
  }
}
