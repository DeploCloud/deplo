"use client";

import * as React from "react";

import type { ActionResult } from "@/lib/result";

/** A debounced people search: the empty query runs at once, typing waits 200 ms. A failed search says so. */
export function usePersonSearch<T>(
  enabled: boolean,
  search: (query: string) => Promise<ActionResult<T[]>>,
  initialSearching = false,
) {
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<T[]>([]);
  const [searching, setSearching] = React.useState(initialSearching);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!enabled) return;
    const q = query.trim();
    let cancelled = false;
    const timer = setTimeout(
      async () => {
        if (!cancelled) setSearching(true);
        const res = await search(q);
        if (cancelled) return;
        setResults(res.ok && res.data ? res.data : []);
        setError(res.ok ? null : res.error);
        setSearching(false);
      },
      q ? 200 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, enabled, search]);

  const reset = React.useCallback(() => {
    setQuery("");
    setResults([]);
    setError(null);
    setSearching(initialSearching);
  }, [initialSearching]);

  return { query, setQuery, results, searching, error, reset };
}
