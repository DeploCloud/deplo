// The panel's addresses that carry a key: whoever reads one could use it.
const KEYED = [
  /^\/+(?:activate|register|moving)\//i,
  /^\/+api\/login-link\//i,
  /^\/+api\/apps\/[^/]+\/deploy-hook\//i,
  /^\/+api\/git\/webhook\//i,
  /^\/+api\/extensions\/[^/]+\/hooks\/[^/]+\//i,
  /^\/+api\/auth\/reset-password\//i,
];

/** The path without what follows such an address. */
export function hidePanelToken(path: string): string {
  for (const keyed of KEYED) {
    const start = keyed.exec(path)?.[0];
    if (start && path.length > start.length) return `${start}…`;
  }
  return path;
}
