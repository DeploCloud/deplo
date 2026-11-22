import { test, after } from "node:test";
import assert from "node:assert/strict";

import {
  __setAuthoritativeAskForTest,
  authoritativeAddresses,
  authoritativeCname,
  type DnsAsk,
} from "./authoritative-dns";

// fise on 22 Nov 2026: Cloudflare's own name servers already served the DNS-only CNAME into the cluster's zone,
// while the caching resolver still held the tunnel's proxied addresses.
const CF = ["172.64.33.1", "173.245.58.1"];
const ZONE_NS = ["2001:db8:546d::3a0c"];
const MEMBERS = ["2001:db8:546d::3bec"];
const STALE = ["104.21.22.101"];

const world: DnsAsk = async (servers, name, type) => {
  const cache = servers.length === 0;
  if (cache) {
    if (type === "NS")
      return name === "example.com"
        ? ["ada.ns.cloudflare.com"]
        : name === "cluster.example.com"
          ? ["ns1.cluster.example.com"]
          : [];
    if (name === "ada.ns.cloudflare.com") return type === "A" ? CF : [];
    if (name === "ns1.cluster.example.com")
      return type === "AAAA" ? ZONE_NS : [];
    // The cache's stale answer: asking it would read the tunnel.
    if (name === "fise.example.com") return type === "A" ? STALE : [];
    return [];
  }
  if (servers.every((s) => CF.includes(s)))
    return name === "fise.example.com" && type === "CNAME"
      ? ["fise-example-com.cluster.example.com"]
      : [];
  if (servers.every((s) => ZONE_NS.includes(s)))
    return name === "fise-example-com.cluster.example.com" &&
      type === "AAAA"
      ? MEMBERS
      : [];
  return null;
};

after(() => __setAuthoritativeAskForTest(null));

test("a stale caching resolver does not fail the DNS check: the zones' own name servers answer it", async () => {
  __setAuthoritativeAskForTest(world);
  assert.deepEqual(await authoritativeAddresses("fise.example.com"), {
    a: [],
    aaaa: MEMBERS,
    via: ["fise-example-com.cluster.example.com"],
  });
});

test("name servers that cannot be asked give no verdict", async () => {
  __setAuthoritativeAskForTest(async (servers, name, type) =>
    servers.length === 0 ? world(servers, name, type) : null,
  );
  assert.equal(await authoritativeAddresses("fise.example.com"), null);
});

// memos on 22 Nov 2026: Deplo wrote the _acme-challenge CNAME in Cloudflare a second after the resolver had cached
// "no such record", and the certificate waited the 30 minutes that answer was kept.
test("a check record Deplo just wrote is read from the zone's own name servers, not a resolver's cache", async () => {
  const acme = "_acme-challenge.memos.example.com";
  __setAuthoritativeAskForTest(async (servers, name, type) =>
    servers.length === 0
      ? world(servers, name, type)
      : servers.every((s) => CF.includes(s)) &&
          name === acme &&
          type === "CNAME"
        ? ["_acme-challenge.memos-example-com.cluster.example.com"]
        : [],
  );
  assert.deepEqual(await authoritativeCname(acme), [
    "_acme-challenge.memos-example-com.cluster.example.com",
  ]);
  __setAuthoritativeAskForTest(async () => null);
  assert.equal(await authoritativeCname(acme), null);
});
