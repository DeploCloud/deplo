"use client";

import { useRouter } from "@/lib/nav";
import { usePoll } from "@/components/shared/use-poll";

const DEFAULT_INTERVAL_MS = 5_000;

// ponytail: each instance owns its own timer, so N rows ask for N refreshes per
// tick. Hoist to one instance driven by a count if a page ever needs dozens.
export function AutoRefresh({
  active,
  intervalMs = DEFAULT_INTERVAL_MS,
}: {
  active: boolean;
  intervalMs?: number;
}) {
  const router = useRouter();
  usePoll(() => router.refresh(), intervalMs, {
    enabled: active,
    immediate: false,
  });
  return null;
}
