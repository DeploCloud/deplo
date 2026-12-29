import { test, after } from "node:test";
import assert from "node:assert/strict";

import {
  __setAuthoritativeAskForTest,
  authoritativeAddresses,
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
    return name === "fise-example-com.cluster.example.com" && type === "AAAA"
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

test("an alias to another zone's top is asked at its own zone, not at the target's", async () => {
  // A resolver answers NS for shop.client.test by following its CNAME to agency.test.
  __setAuthoritativeAskForTest(async (servers, name, type) => {
    if (servers.length === 0) {
      if (type === "CNAME")
        return name === "shop.client.test" ? ["agency.test"] : [];
      if (type === "NS")
        return name === "client.test"
          ? ["ns.client.test"]
          : name.endsWith("test")
            ? ["ns.agency.test"]
            : [];
      if (type === "A" && name === "ns.client.test") return ["192.0.2.1"];
      if (type === "A" && name === "ns.agency.test") return ["192.0.2.2"];
      return [];
    }
    if (servers[0] === "192.0.2.1")
      return name === "shop.client.test" && type === "CNAME"
        ? ["agency.test"]
        : name === "shop.client.test"
          ? []
          : null;
    if (name !== "agency.test") return null;
    return type === "A" ? ["203.0.113.5"] : [];
  });
  assert.deepEqual(await authoritativeAddresses("shop.client.test"), {
    a: ["203.0.113.5"],
    aaaa: [],
    via: ["agency.test"],
  });
});

test("a name only a private network's DNS knows is answered by the system's resolver", async () => {
  __setAuthoritativeAskForTest(async (servers, name, type) => {
    assert.deepEqual(servers, []);
    return name === "app.home.lan" && type === "A" ? ["192.168.1.20"] : [];
  });
  assert.deepEqual(await authoritativeAddresses("app.home.lan"), {
    a: ["192.168.1.20"],
    aaaa: [],
    via: [],
  });
  assert.deepEqual(await authoritativeAddresses("gone.home.lan"), {
    a: [],
    aaaa: [],
    via: [],
  });
});
