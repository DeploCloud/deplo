import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import {
  __resetDnsLookupForTest,
  __setDnsLookupForTest,
  assertSafeOutboundHost,
  assertSafeOutboundUrl,
} from "./outbound-url";

// Every IPv6 spelling of an internal IPv4 - v4-mapped, NAT64, 6to4, Teredo - is judged as that IPv4.
before(() => {
  __setDnsLookupForTest(async (host) => {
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

// The DNS check fails open, so a name it cannot resolve must not be what waves a host through.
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
