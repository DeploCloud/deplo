let offsetMs = 0;

/** Learns how far the panel's clock is from this browser's, from any answer it gave. */
export function noteServerTime(res: Response): void {
  const at = Date.parse(res.headers.get("date") ?? "");
  if (!Number.isNaN(at)) offsetMs = at - Date.now();
}

/** Now by the panel's clock: what a time the panel stamped is compared with. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}
