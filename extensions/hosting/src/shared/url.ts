/** An IPv4 address as everybody writes it: no leading zeros, no missing part. */
export const V4 =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

// No user name before the host: it would hide where the link goes.
const LINK =
  /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::(\d{1,5}))?(?:[/?#][^\s\\]*)?$/i;

/** A link a person can open. The worker has no URL to ask. */
export function isLink(text: string): boolean {
  const [, host, port = "443"] = LINK.exec(text) ?? [];
  if (!host || text.length > 2048 || Number(port) > 65535) return false;
  // A host that ends in a number is read as an address.
  return !/(^|\.)(\d+|0x[0-9a-f]*)$/i.test(host) || V4.test(host);
}
