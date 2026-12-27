/** The status a row shows: the live one only while the server still has it running. */
export function shownStatus<S>(
  overlay: ReadonlyMap<string, S>,
  id: string,
  serverStatus: S,
  serverInProgress: boolean,
): S {
  return serverInProgress ? (overlay.get(id) ?? serverStatus) : serverStatus;
}

/** The version each App runs, which the server refuses to delete: its newest finished one, no preview's. Newest first. */
export function runningIds(
  rows: {
    id: string;
    appId: string;
    status: string;
    prNumber?: number | null;
  }[],
): Set<string> {
  const byApp = new Map<string, string>();
  for (const r of rows)
    if (r.status === "ready" && r.prNumber == null && !byApp.has(r.appId))
      byApp.set(r.appId, r.id);
  return new Set(byApp.values());
}

// Records `id`'s live status and forgets ids no longer on screen, so a long session stays small.
export function withLiveStatus<S>(
  prev: ReadonlyMap<string, S>,
  id: string,
  status: S,
  onScreen: ReadonlySet<string>,
): ReadonlyMap<string, S> {
  if (prev.get(id) === status) return prev;
  const next = new Map<string, S>();
  for (const [k, v] of prev) if (onScreen.has(k)) next.set(k, v);
  next.set(id, status);
  return next;
}
