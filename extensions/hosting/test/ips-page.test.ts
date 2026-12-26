import assert from "node:assert/strict";
import { test } from "node:test";
import { anIp, hosting } from "./host";
import { openPage } from "./page";
import { seed, twoCustomers } from "./sold";

const FREE = "203.0.113.11";
const holders = (host: ReturnType<typeof hosting>) =>
  host.deplo.assignments.filter((a) => !a.releasedAt).map((a) => a.address);

test("a gift that stopped half way is marked, and Finish ends it", async (t) => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, {
    service_ips: [
      anIp(),
      anIp({ address: FREE, kind: "dedicated", main: false }),
    ],
  });
  const page = await openPage(t, host, "ips");
  assert.match(page.text(), /Mario Rossi.*Not finished/);
  await page.press("Finish");
  assert.deepEqual(holders(host), [FREE]);
  assert.doesNotMatch(page.text(), /Not finished/);
  assert.ok(page.buttons().includes("Take back"));
});

test("a new use is asked before it is set, and Cancel leaves it as it was", async (t) => {
  const host = hosting();
  await twoCustomers(host);
  const page = await openPage(t, host, "ips");
  const usage = () =>
    page.body
      .all("select")
      .find(
        (s) =>
          (s as unknown as { ariaLabel?: string }).ariaLabel ===
          `Use of ${FREE}`,
      )!;
  const change = async (to: string) => {
    usage().value = to;
    void usage().onchange?.();
    await page.settle();
  };
  const kind = () => host.deplo.pool.find((p) => p.address === FREE)?.kind;
  await change("none");
  await page.press("Cancel");
  assert.equal(kind(), "dedicated");
  assert.equal(usage().value, "dedicated");
  await change("none");
  await page.press("Change");
  assert.equal(kind(), null);
});

test("the usual address says why it cannot be dedicated", async (t) => {
  const page = await openPage(t, hosting(), "ips");
  const [use] = page.body
    .all("select")
    .filter((s) => s.all("option").length === 3);
  assert.deepEqual(
    use.all("option").map((o) => o.disabled),
    [false, false, true],
  );
  assert.match(page.text(), /go out to the internet from it/);
});

test("an address is given to a service found by its customer", async (t) => {
  const host = hosting();
  await twoCustomers(host);
  const page = await openPage(t, host, "ips");
  await page.press("Give to a service");
  assert.deepEqual(
    page.body
      .all(".choice")
      .flatMap((c) => c.all("input"))
      .map((i) => i.value),
    ["svc_2", "svc_1"],
  );
  assert.equal(page.button("Give to a service").disabled, true);
  await page.set("serviceId", "svc_1");
  await page.press("Give to a service");
  // The last button with this name: the other free address.
  assert.deepEqual(holders(host), ["203.0.113.12"]);
  assert.match(page.text(), /Mario Rossi/);
});

test("who had an address opens in a window of its own", async (t) => {
  const host = hosting();
  await twoCustomers(host);
  const page = await openPage(t, host, "ips");
  await page.press("History");
  assert.equal(page.body.all("dialog").length, 1);
  assert.match(page.text(), /Nobody has had this address/);
  await page.press("Close");
  assert.equal(page.body.all("dialog").length, 0);
});
