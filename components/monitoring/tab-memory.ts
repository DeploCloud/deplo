"use client";

import * as React from "react";
import { gqlAction } from "@/lib/graphql-client";
import { useTeamSlug } from "@/lib/nav";
import { usePoll } from "@/components/shared/use-poll";

// What Monitoring last showed in this tab: coming back paints it at once and refreshes underneath.
type Entry = { at: number; value: unknown };
let memory: { team: string; entries: Map<string, Entry> } | null = null;
const listeners = new Set<() => void>();
// A remount this soon after an answer shows it instead of asking again.
const FRESH_MS = 5_000;

function entries(team: string | null): Map<string, Entry> {
  // On the server one module serves every request, so nothing is kept there.
  if (typeof window === "undefined" || !team) return new Map();
  if (memory?.team !== team) memory = { team, entries: new Map() };
  return memory.entries;
}

function keep(team: string | null, key: string, value: unknown) {
  entries(team).set(key, { at: Date.now(), value });
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Keeps `value` under `key` for the next time this tab opens Monitoring. */
export function useKeep(key: string, value: unknown) {
  const team = useTeamSlug();
  React.useEffect(() => keep(team, key, value), [team, key, value]);
}

/** useState that starts from what this tab last kept under `key`. */
export function useKept<T>(key: string, initial: (kept: T | undefined) => T) {
  const team = useTeamSlug();
  const state = React.useState<T>(() =>
    initial(entries(team).get(key)?.value as T | undefined),
  );
  useKeep(key, state[0]);
  return state;
}

/** A GraphQL read polled every `pollMs` (which may follow the answer), answering at once with the last answer this tab kept. */
export function useKeptQuery<T>(
  query: string,
  variables: Record<string, unknown>,
  pollMs: number | ((answer: T | undefined) => number),
): T | undefined {
  const team = useTeamSlug();
  const vars = JSON.stringify(variables);
  const key = query + vars;
  const entry = React.useSyncExternalStore(
    subscribe,
    () => entries(team).get(key),
    () => undefined,
  );
  usePoll(
    async (signal) => {
      if (Date.now() - (entries(team).get(key)?.at ?? 0) <= FRESH_MS) return;
      const res = await gqlAction<T>(query, JSON.parse(vars), undefined, {
        signal,
      });
      if (res.ok && res.data) keep(team, key, res.data);
    },
    typeof pollMs === "function"
      ? pollMs(entry?.value as T | undefined)
      : pollMs,
    { key: `${team} ${key}` },
  );
  return entry?.value as T | undefined;
}
