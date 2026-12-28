import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
  serverAddressChoices,
  serverAddresses,
  serverDnsAddresses,
  serverWildcardIp,
} from "./addresses";
import {
  __resetDnsResolve4ForTest,
  __setDnsResolve4ForTest,
  __setDnsResolve6ForTest,
} from "../domains/dns-resolve";
import type { Server } from "../../types/server";

const PANEL_IP = "203.0.113.200";
const agent = {
  port: 9443,
  certFingerprint: "pin",
  certPem: "",
  version: "",
};
const at = (ip: string, withAgent = false): Server =>
  ({
    id: `srv_${ip}`,
    host: ip,
    ip,
    agent: withAgent ? agent : undefined,
    // The installer's own server, as Deplo marks it (ADR-0050).
    deploHost: ip === PANEL_IP,
  }) as unknown as Server;

before(() => {
  process.env.DEPLO_SERVER_IP = PANEL_IP;
});

beforeEach(() => {
  __setDnsResolve4ForTest(async (n) =>
    n === "box.example" ? ["198.51.100.7"] : [],
  );
  __setDnsResolve6ForTest(async (n) =>
    n === "box.example" ? ["2001:DB8::7"] : [],
  );
  __setAgentAddressesForTest(async () => null);
});

after(() => {
  delete process.env.DEPLO_SERVER_IP;
  __resetDnsResolve4ForTest();
  __resetAgentAddressesForTest();
});

test("a literal address is its own family; IPv6 is not known complete without the agent", async () => {
  assert.deepEqual(await serverAddresses(at("198.51.100.1")), {
    v4: ["198.51.100.1"],
    v6: [],
    v6Known: false,
    usual: [],
  });
  assert.deepEqual(await serverAddresses(at("2001:0db8::1")), {
    v4: [],
    v6: ["2001:db8::1"],
    v6Known: false,
    usual: [],
  });
});

test("a server added by name has its name's A and AAAA records, never the panel's", async () => {
  assert.deepEqual(await serverAddresses(at("box.example")), {
    v4: ["198.51.100.7"],
    v6: ["2001:db8::7"],
    v6Known: false,
    usual: [],
  });
  assert.deepEqual((await serverAddresses(at("gone.example"))).v4, []);
});

test("an agent that reports its addresses makes the IPv6 list complete, even when empty", async () => {
  __setAgentAddressesForTest(async () => ["198.51.100.9", "2001:db8::42"]);
  assert.deepEqual(await serverAddresses(at("198.51.100.1", true)), {
    v4: ["198.51.100.1", "198.51.100.9"],
    v6: ["2001:db8::42"],
    v6Known: true,
    usual: ["198.51.100.9", "2001:db8::42"],
  });
  __setAgentAddressesForTest(async () => []);
  assert.equal((await serverAddresses(at("198.51.100.1", true))).v6Known, true);
});

test("an agent too old to report, or unreachable, leaves IPv6 unknown", async () => {
  __setAgentAddressesForTest(async () => null);
  assert.equal(
    (await serverAddresses(at("198.51.100.1", true))).v6Known,
    false,
  );
});

test("serverWildcardIp: a generated name gets this server's own address or none, never the panel's for another machine", async () => {
  assert.equal(await serverWildcardIp(at("198.51.100.1")), "198.51.100.1");
  assert.equal(await serverWildcardIp(at("box.example")), "198.51.100.7");
  assert.equal(await serverWildcardIp(at("2001:db8::1")), "2001:db8::1");
  assert.equal(await serverWildcardIp(at("gone.example")), null);
  __setAgentAddressesForTest(async () => ["198.51.100.9", "2001:db8::1"]);
  assert.equal(await serverWildcardIp(at("2001:db8::1", true)), "198.51.100.9");
  assert.equal(await serverWildcardIp(at("127.0.0.1")), PANEL_IP);
  assert.equal(await serverWildcardIp(null), PANEL_IP);
});

test("loopback, or no server at all, means the machine Deplo runs on", async () => {
  assert.deepEqual((await serverAddresses(at("127.0.0.1"))).v4, [PANEL_IP]);
  assert.deepEqual((await serverAddresses(at("localhost"))).v4, [PANEL_IP]);
  assert.deepEqual((await serverAddresses(null)).v4, [PANEL_IP]);
});

const choosing = (
  ip: string,
  family: Server["generatedAddressFamily"],
  withAgent = true,
): Server => ({ ...at(ip, withAgent), generatedAddressFamily: family });

test("serverWildcardIp: an IPv6 is picked only when asked for, or when the host has nothing else", async () => {
  __setAgentAddressesForTest(async () => ["198.51.100.9", "2001:db8::9"]);
  assert.equal(
    await serverWildcardIp(choosing("198.51.100.9", null)),
    "198.51.100.9",
  );
  assert.equal(
    await serverWildcardIp(choosing("198.51.100.9", "ipv4")),
    "198.51.100.9",
  );
  assert.equal(
    await serverWildcardIp(choosing("198.51.100.9", "ipv6")),
    "2001:db8::9",
  );
  assert.equal(
    await serverWildcardIp(choosing("box.example", "ipv6", false)),
    "2001:db8::7",
  );
  __setAgentAddressesForTest(async () => ["198.51.100.9"]);
  assert.equal(
    await serverWildcardIp(choosing("198.51.100.9", "ipv6")),
    "198.51.100.9",
    "a host with no IPv6 keeps a working IPv4 name",
  );
});

test("serverWildcardIp: a private or link-local IPv6 never ends up in a name", async () => {
  __setAgentAddressesForTest(async () => ["fd00::1", "fe80::1"]);
  assert.equal(await serverWildcardIp(choosing("fd00::1", "ipv6")), null);
});

test("the Deplo host takes its kinds from what the installer measured", async () => {
  process.env.DEPLO_SERVER_IPV6 = "2001:db8::200";
  try {
    assert.equal(await serverWildcardIp(choosing("127.0.0.1", null)), PANEL_IP);
    assert.equal(
      await serverWildcardIp(choosing("127.0.0.1", "ipv6")),
      "2001:db8::200",
    );
    assert.deepEqual((await serverAddresses(null)).v6, ["2001:db8::200"]);
  } finally {
    delete process.env.DEPLO_SERVER_IPV6;
  }
});

test("automatic on the Deplo host follows the installer, not the address its row was enrolled at", async () => {
  process.env.DEPLO_SERVER_IP = "2001:db8::200";
  process.env.DEPLO_SERVER_IPV4 = PANEL_IP;
  try {
    assert.equal(
      await serverWildcardIp(choosing(PANEL_IP, null)),
      "2001:db8::200",
    );
    assert.equal(await serverWildcardIp(choosing(PANEL_IP, "ipv4")), PANEL_IP);
  } finally {
    process.env.DEPLO_SERVER_IP = PANEL_IP;
    delete process.env.DEPLO_SERVER_IPV4;
  }
});

test("a Deplo host moved to a new address in Settings names its apps there, not where the installer saw it", async () => {
  const moved = {
    ...choosing("198.51.100.50", null, false),
    host: PANEL_IP,
    deploHost: true,
  };
  assert.equal(await serverWildcardIp(moved), "198.51.100.50");
});

test("an IPv6-only server's deplo-clat IPv4 never names it", async () => {
  __setAgentAddressesForTest(async () => ["192.0.0.1", "2001:db8::9"]);
  assert.deepEqual((await serverAddresses(at("2001:db8::9", true))).v4, []);
  assert.equal(await serverWildcardIp(at("2001:db8::9", true)), "2001:db8::9");
});

const routed = (ip: string, connectedFrom: string, withAgent = false) => ({
  ...at(ip, withAgent),
  connectedFrom,
  behindRouter: true,
});

test("behind a router, DNS and generated names use its address when the server has no public one", async () => {
  assert.deepEqual(
    (await serverDnsAddresses(routed("10.0.0.5", "198.51.100.20"))).v4,
    ["198.51.100.20", "10.0.0.5"],
  );
  assert.equal(
    await serverWildcardIp(routed("", "198.51.100.20")),
    "198.51.100.20",
  );
  assert.deepEqual(
    (await serverAddresses(routed("10.0.0.5", "198.51.100.20"))).v4,
    ["10.0.0.5"],
    "it is not one of the server's own",
  );

  __setAgentAddressesForTest(async () => ["203.0.113.7"]);
  assert.deepEqual(
    (await serverDnsAddresses(routed("10.0.0.5", "198.51.100.20", true))).v4,
    ["203.0.113.7", "10.0.0.5"],
    "a public address of its own wins",
  );
});

test("a private or carrier-grade address it connects from is never a DNS target", async () => {
  for (const from of ["10.9.9.9", "192.168.1.1", "100.64.0.9", "192.0.0.1"]) {
    assert.deepEqual((await serverDnsAddresses(routed("", from))).v4, []);
    assert.equal(await serverWildcardIp(routed("", from)), null);
  }
  assert.deepEqual((await serverDnsAddresses(routed("", "fd00::9"))).v6, []);
});

test("a server on Deplo's own network is named by the private address both sides see", async () => {
  __setAgentAddressesForTest(async () => [], ["10.0.0.5"]);
  assert.equal(
    await serverWildcardIp(routed("", "10.0.0.5", true)),
    "10.0.0.5",
  );
  assert.deepEqual(await serverAddressChoices(routed("", "10.0.0.5", true)), {
    ipv4: "10.0.0.5",
    ipv6: null,
    inUse: "10.0.0.5",
  });
  assert.deepEqual(
    (await serverDnsAddresses(routed("", "10.0.0.5", true))).v4,
    [],
    "public DNS never points there",
  );
  assert.equal(
    await serverWildcardIp(routed("", "10.0.0.1", true)),
    null,
    "a router's private address is not the server's",
  );
});

test("the address an admin typed is the first DNS target, the server's own stay right", async () => {
  const typed = { ...at("203.0.113.5"), preferredAddress: "198.51.100.30" };
  assert.deepEqual((await serverDnsAddresses(typed)).v4, [
    "198.51.100.30",
    "203.0.113.5",
  ]);
});
