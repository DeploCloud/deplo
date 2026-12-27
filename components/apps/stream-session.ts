import {
  isServerDisconnected,
  subscribeServerConnection,
} from "@/lib/server-connection";

/** Runs `reopen` when the panel answers again after being away: no stream outlives that. */
export function onServerBack(reopen: () => void): () => void {
  return subscribeServerConnection(() => {
    if (!isServerDisconnected()) reopen();
  });
}

// A beacon is a POST, and these routes close a session only on DELETE.
export function closeStreamSession(base: string, sessionId: string): void {
  fetch(`${base}?sessionId=${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    keepalive: true,
  }).catch(() => {});
}

// One request at a time, or two keys typed fast can reach the container swapped.
export function orderedInput(
  send: (data: string) => Promise<unknown>,
): (data: string) => void {
  let queued = "";
  let sending = false;
  const flush = async () => {
    sending = true;
    while (queued) {
      const data = queued;
      queued = "";
      await send(data).catch(() => {});
    }
    sending = false;
  };
  return (data) => {
    queued += data;
    if (!sending) void flush();
  };
}
