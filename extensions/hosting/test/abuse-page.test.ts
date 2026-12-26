import assert from "node:assert/strict";
import { test } from "node:test";
import { hosting } from "./host";
import { openPage } from "./page";
import { twoCustomers } from "./sold";

test("the form asks in words for what is missing, field by field", async (t) => {
  const page = await openPage(t, hosting(), "abuse");
  await page.press("Search");
  assert.equal(
    page.wrong("ip"),
    "Enter the IP address of one of your servers.",
  );
  const [ip] = page.body
    .all('[data-field="ip"]')
    .flatMap((f) => f.all("input"));
  ip.value = "203.0.113.11";
  await page.press("Search");
  assert.equal(page.wrong("at"), "Enter a date and time in the past.");
  assert.doesNotMatch(page.text(), /One of the values/);
});

test("visits need a domain, and never read the connections instead", async (t) => {
  const host = hosting();
  const page = await openPage(t, host, "abuse");
  const look = page.body.all("select")[0];
  look.value = "visits";
  look.onchange?.();
  page.control("ip").value = "203.0.113.11";
  page.control("at").value = "2026-12-20T10:00:00";
  await page.press("Search");
  assert.equal(page.wrong("host"), "Enter a domain, such as app.example.com.");
  page.control("host").value = "https://Shop.example.com/login";
  await page.press("Search");
  const asked = host.calls.find((c) => c.action === "abuse.search");
  assert.equal((asked?.input as { host: string }).host, "shop.example.com");
});

test("an hour in UTC is asked in UTC, seconds too", async (t) => {
  const host = hosting();
  await twoCustomers(host);
  const page = await openPage(t, host, "abuse");
  page.control("ip").value = "203.0.113.11";
  page.control("at").value = "2026-10-25T00:30:15";
  const zone = page.body
    .all("select")
    .find((s) => s.all("option").some((o) => o.value === "utc"))!;
  zone.value = "utc";
  zone.onchange?.();
  await page.press("Search");
  const asked = host.calls.find((c) => c.action === "abuse.search");
  assert.equal((asked?.input as { at: string }).at, "2026-10-25T00:30:15.000Z");
  assert.match(page.text(), /No line found/);
});

test("a search that dies of time says to use less of it", async (t) => {
  const host = hosting();
  const { DeploError } = await import("@deplocloud/sdk/ui");
  host.call = () => Promise.reject(new DeploError("TIMEOUT", "over"));
  const page = await openPage(t, host, "abuse");
  page.control("ip").value = "203.0.113.11";
  page.control("at").value = "2026-12-20T10:00:00";
  await page.press("Search");
  assert.match(page.text(), /Use a shorter time and try again/);
});

test("a result opens only what the person may see", async (t) => {
  const host = hosting();
  await twoCustomers(host);
  Object.assign(host.deplo.abuse, {
    searched: 1,
    matches: [
      {
        teamId: "team_1",
        teamName: "Mario Rossi apps",
        nowTeamId: null,
        nowTeamName: null,
        appId: "app_1",
        name: "app_1",
        ownerToday: false,
        address: "own",
        since: "2026-12-25T10:00:00.000Z",
        until: null,
        rows: [
          {
            kind: "connection",
            at: "2026-12-25T23:59:59.000Z",
            serverName: "server-1",
            protocol: "tcp",
            sourceIp: "172.18.0.2",
            sourcePort: 40000,
            destinationIp: "198.51.100.9",
            destinationPort: 25,
            egressIp: "203.0.113.11",
          },
        ],
      },
    ],
  });
  const opens = async (...may: string[]) => {
    const page = await openPage(t, host, "abuse", {
      who: {
        permissions: ["search_abuse", ...may].map((p) => `ext.hosting.${p}`),
      },
    });
    page.control("ip").value = "203.0.113.11";
    page.control("at").value = "2026-12-25T23:59:59";
    await page.press("Search");
    assert.match(page.text(), /Mario Rossi/);
    return page.buttons().filter((b) => b.startsWith("Open"));
  };
  assert.deepEqual(await opens(), []);
  assert.deepEqual(await opens("view_services"), ["Open the service"]);
  assert.deepEqual(await opens("view_customers"), ["Open the customer"]);
});
