// A beacon is a POST, and these routes close a session only on DELETE.
export function closeStreamSession(base: string, sessionId: string): void {
  fetch(`${base}?sessionId=${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    keepalive: true,
  }).catch(() => {});
}
