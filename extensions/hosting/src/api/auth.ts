import type { WebhookRequest } from "@deplocloud/sdk/manifest";
import { sameText, sha256 } from "../shared/crypto";
import { all, update } from "../shared/store";
import { type IntegrationRow, type Refusal, refuse } from "../shared/types";

const MINUTE_MS = 60_000;
const BEARER = /^Bearer +((dhk_[0-9a-f]{8})_[A-Za-z0-9_-]{43})$/i;
// No key has this hash: an unknown prefix takes the same work as a wrong key.
const NO_HASH = "0".repeat(64);

/** One spelling for each address: 2001:DB8::1 is 2001:db8:0:0:0:0:0:1, ::ffff:192.0.2.1 is 192.0.2.1. */
export function canonicalIp(ip: string): string {
  const text = ip
    .trim()
    .toLowerCase()
    .replace(/^::ffff:(?=\d+\.)/, "");
  if (!text.includes(":")) return text;
  const [head, tail] = text
    .split("::")
    .map((part) => (part ? part.split(":") : []));
  const zeros = Math.max(0, 8 - head.length - (tail?.length ?? 0));
  return [...head, ...Array<string>(zeros).fill("0"), ...(tail ?? [])]
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}

async function byKey(header = ""): Promise<IntegrationRow | null> {
  const [, key, prefix] = BEARER.exec(header) ?? [];
  if (!key) return null;
  const [hash, rows] = await Promise.all([
    sha256(key),
    all("integrations", { key_prefix: prefix }),
  ]);
  if (!rows.length) sameText(hash, NO_HASH);
  const row = rows.find((r) => sameText(hash, r.key_hash));
  return row && !row.disabled_at ? row : null;
}

/** Whose key it is, and why the request stops here, if it does. */
export async function authenticate({ headers, ip }: WebhookRequest): Promise<{
  integration: IntegrationRow | null;
  refused: Refusal | null;
}> {
  const integration = await byKey(headers.authorization);
  if (!integration)
    return {
      integration,
      refused: refuse(
        "invalid_key",
        "billing",
        "This key is not valid. Create one in Hosting > Integrations.",
      ).error,
    };

  const now = Date.now();
  const passed = now - Date.parse(integration.window_start);
  const fresh = passed < 0 || passed >= MINUTE_MS;
  const count = fresh ? 1 : integration.window_count + 1;
  const within = count <= integration.per_minute;
  const allowed: string[] = JSON.parse(integration.allowed_ips_json);
  const comes =
    !allowed.length ||
    (!!ip && allowed.some((a) => canonicalIp(a) === canonicalIp(ip)));
  const at = new Date(now).toISOString();
  // Runs go one at a time, so nobody else counts between the reading and this.
  if (within)
    await update(
      "integrations",
      { id: integration.id },
      {
        window_count: count,
        ...(fresh && { window_start: at }),
        ...(comes && { last_seen_at: at }),
      },
    );
  if (!comes)
    return {
      integration,
      refused: refuse(
        "ip_not_allowed",
        "provider",
        `This key does not accept requests from ${ip || "an unknown address"}. Add the address in Hosting > Integrations.`,
      ).error,
    };
  if (within) return { integration, refused: null };
  const retryAfter = Math.max(1, Math.ceil((MINUTE_MS - passed) / 1000));
  return {
    integration,
    refused: refuse(
      "rate_limited",
      "billing",
      `Too many requests. Try again in ${retryAfter} seconds.`,
      { retryAfter },
    ).error,
  };
}
