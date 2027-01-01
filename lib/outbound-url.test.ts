import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { isIPv4, type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";

import {
  __resetDnsLookupForTest,
  __setDnsLookupForTest,
  addressLabel,
  assertSafeOutboundHost,
  assertSafeOutboundUrl,
  fetchPublic,
  isOwnNetwork,
} from "./outbound-url";
import { runWithLocale } from "./i18n/request-locale";

// Every IPv6 spelling of an internal IPv4 - v4-mapped, NAT64, 6to4, Teredo - is judged as that IPv4.
before(() => {
  __setDnsLookupForTest(async (host) => {
    if (host === "nxdomain.example") throw new Error("ENOTFOUND");
    // The offline guard lets only a loopback name through to the dial; this one answers like a rebound name.
    if (host === "rebound.localhost")
      return [{ address: "93.184.216.34" }, { address: "127.0.0.1" }];
    if (host === "nat64.example") return [{ address: "64:ff9b::7f00:1" }];
    if (host === "sixtofour.example") return [{ address: "2002:c0a8:101::1" }];
    return [{ address: "93.184.216.34" }];
  });
});

after(() => __resetDnsLookupForTest());

const refused = (url: string) =>
  assert.rejects(
    () => assertSafeOutboundUrl(url, "Webhook"),
    /private or internal/,
    url,
  );
const allowed = (url: string) => assertSafeOutboundUrl(url, "Webhook");

test("embedded-IPv4 forms of an internal address are refused", async () => {
  await refused("https://[::ffff:10.0.0.1]/");
  await refused("https://[::ffff:a00:1]/");
  await refused("https://[64:ff9b::7f00:1]/");
  await refused("https://[64:ff9b:1::a9fe:a9fe]/");
  await refused("https://[2002:7f00:1::1]/");
  await refused("https://[2002:c0a8:101::]/");
  await refused("https://[2001:0:0:0:0:0:80ff:fffe]/");
  await refused("https://[0:0:0:0:0:0:0:1]/");
  await refused("https://[fe80::1]/");
  await refused("https://[fd12::1]/");
  await refused("https://[::127.0.0.1]/");
  await refused("https://[::7f00:1]/");
  await refused("https://[::ffff:0:7f00:1]/");
  await refused("https://[fec0::1]/");
  await refused("https://[ff02::1]/");
});

test("benchmark, reserved and multicast IPv4 ranges are refused", async () => {
  for (const ip of [
    "198.18.0.1",
    "198.19.255.1",
    "192.0.0.8",
    "224.0.0.1",
    "240.0.0.1",
  ])
    await refused(`https://${ip}/`);
  await allowed("https://198.20.0.1/");
});

test("a DNS answer in one of those forms is refused too", async () => {
  await refused("https://nat64.example/hook");
  await refused("https://sixtofour.example/hook");
});

test("public addresses in every spelling stay allowed", async () => {
  await allowed("https://[2606:4700::1111]/");
  await allowed("https://[2002:808:808::1]/");
  await allowed("https://[64:ff9b::808:808]/");
  await allowed("https://[::ffff:8.8.8.8]/");
  await allowed("https://example.com/hook");
});

// A name no resolver can read never reaches the lookup at all.
test("a host no resolver can read is refused, not waved through", async () => {
  for (const host of ["[", "[fd00", "a b", ""])
    await assert.rejects(
      () => assertSafeOutboundHost(host, "SMTP host"),
      /SMTP host must be a valid host name/,
      JSON.stringify(host),
    );
  await assert.rejects(
    () => assertSafeOutboundHost("0x7f.1", "SMTP host"),
    /private or internal/,
  );
  await assertSafeOutboundHost("[2606:4700::1111]", "SMTP host");
  await assertSafeOutboundHost("smtp.例え.jp", "SMTP host");
});

test("the check answers the address it judged", async () => {
  assert.equal(
    await assertSafeOutboundHost("smtp.example", "SMTP host"),
    "93.184.216.34",
  );
  assert.equal(
    await assertSafeOutboundHost(" 8.8.8.8 ", "SMTP host"),
    "8.8.8.8",
  );
});

test("a name no resolver answers for is refused, not waved through", async () => {
  await assert.rejects(
    () => assertSafeOutboundUrl("https://nxdomain.example/hook", "Webhook"),
    /Webhook could not be looked up/,
  );
});

test("a label of ours reads in the reader's language, English in the message", async () => {
  await assert.rejects(
    runWithLocale("it", () =>
      assertSafeOutboundHost("10.0.0.1", addressLabel("smtpHost")),
    ),
    {
      message: "SMTP host must not point at a private or internal address",
      localized:
        "L'host SMTP non deve puntare a un indirizzo privato o interno",
    },
  );
});

const causeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    const cause = (e as { cause?: Error }).cause;
    return cause?.message ?? String(e);
  }
  return "answered";
};

test("the dial judges the address it opens, so a name cannot rebind after the check", async () => {
  let hits = 0;
  const server = createServer((_, res) => {
    hits++;
    res.end("internal");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as AddressInfo;
  try {
    for (const url of [
      `http://rebound.localhost:${port}/`,
      `http://127.0.0.1:${port}/`,
      `http://[::ffff:7f00:1]:${port}/`,
    ])
      assert.match(await causeOf(fetchPublic(url)), /private or internal/, url);
    assert.equal(hits, 0);
  } finally {
    server.close();
  }
});

test("a private address an admin allowed still never reaches this machine, its link or its networks", async () => {
  const mine = Object.values(networkInterfaces())
    .flat()
    .map((i) => i!.address)
    .filter(isIPv4);
  for (const a of [
    ...mine,
    ...["0.0.0.0", "127.0.0.1", "169.254.169.254", "224.0.0.1"],
    ...["::1", "::", "fe80::1%eth0", "ff02::1", "::ffff:127.0.0.1"],
    ...["::ffff:7f00:1", "64:ff9b::a9fe:a9fe", "nonsense::x"],
  ])
    assert.equal(isOwnNetwork(a), true, a);
  for (const a of ["203.0.113.7", "fd12:3456::1", "2606:4700::1111"])
    assert.equal(isOwnNetwork(a), false, a);

  const server = createServer((_, res) => res.end("internal"));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as AddressInfo;
  try {
    for (const host of ["127.0.0.1", "rebound.localhost"])
      assert.match(
        await causeOf(
          fetchPublic(`http://${host}:${port}/`, {}, { privateToo: true }),
        ),
        /private or internal/,
      );
  } finally {
    server.close();
  }
});
