import { WILDCARD_SUFFIXES } from "./wildcard-dns";

export type WwwRedirect = "none" | "toThis" | "toCounterpart";

const TWO_LABEL_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "me.uk",
  "ac.uk",
  "gov.uk",
  "ltd.uk",
  "plc.uk",
  "co.jp",
  "or.jp",
  "ne.jp",
  "ac.jp",
  "co.kr",
  "or.kr",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "com.br",
  "net.br",
  "org.br",
  "com.mx",
  "com.ar",
  "com.co",
  "com.pe",
  "com.uy",
  "com.ve",
  "com.ec",
  "com.tr",
  "com.cn",
  "com.tw",
  "com.hk",
  "com.sg",
  "com.my",
  "com.ph",
  "com.pl",
  "com.ua",
  "com.ru",
  "com.es",
  "com.pt",
  "com.gr",
  "co.nz",
  "net.nz",
  "org.nz",
  "co.za",
  "co.in",
  "co.il",
  "co.th",
  "co.id",
  "co.at",
]);

const WILDCARD_DNS_SUFFIXES = [
  ...WILDCARD_SUFFIXES.map((s) => `.${s}`),
  ".localhost",
];

function clean(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[./]+$/, "");
}

export function wwwCounterpart(host: string): string | null {
  const h = clean(host);
  if (!h || h.includes("/") || h.includes(" ")) return null;
  if (/^[0-9.]+$/.test(h)) return null;
  if (h.startsWith("www.")) {
    const bare = h.slice(4);
    return bare.split(".").length >= 2 && !isWildcardDnsHost(bare)
      ? bare
      : null;
  }
  if (isWildcardDnsHost(h)) return null;
  const labels = h.split(".");
  const apex =
    labels.length === 2 ||
    (labels.length === 3 && TWO_LABEL_SUFFIXES.has(labels.slice(-2).join(".")));
  return apex ? `www.${h}` : null;
}

export function isWildcardDnsHost(host: string): boolean {
  return WILDCARD_DNS_SUFFIXES.some((s) => host.endsWith(s));
}

/** The row a www pair is made of: the hostname's own, before any of its path routes. */
export function hostRow<T extends { name: string; pathPrefix?: string }>(
  domains: T[],
  host: string,
): T | undefined {
  const rows = domains.filter((d) => clean(d.name) === clean(host));
  return rows.find((d) => !d.pathPrefix?.trim()) ?? rows[0];
}

export function deriveWwwRedirect(
  host: string,
  domains: { name: string; redirectTo?: string | null; pathPrefix?: string }[],
): WwwRedirect {
  const h = clean(host);
  const counterpart = wwwCounterpart(h);
  if (!counterpart) return "none";
  const self = hostRow(domains, h);
  if (self && clean(self.redirectTo ?? "") === counterpart)
    return "toCounterpart";
  const other = hostRow(domains, counterpart);
  if (other && clean(other.redirectTo ?? "") === h) return "toThis";
  return "none";
}
