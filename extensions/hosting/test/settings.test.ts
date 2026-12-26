import assert from "node:assert/strict";
import { test } from "node:test";
import { insert, writeKv } from "../src/shared/store";
import type { Page, Result, StaffActionRow } from "../src/shared/types";
import type { AllSettings } from "../src/staff/settings";
import { type HostingHost, hosting } from "./host";
import { openPage } from "./page";

const save = (host: HostingHost, input: object) =>
  host.call<Result<null>>("settings.save", input);
const read = async (host: HostingHost) => {
  const r = await host.call<Result<AllSettings>>("settings.read");
  assert.ok(r.ok);
  return r.value;
};

test("a wait of 0 or 61 minutes is refused; a setting not given does not change", async () => {
  const host = hosting();
  for (const maxWaitMinutes of [0, 61, 1.5, null]) {
    const r = await save(host, { maxWaitMinutes });
    assert.ok(!r.ok);
    assert.equal(r.error.code, "invalid_value");
    assert.equal(r.error.field, "maxWaitMinutes");
  }
  const before = await read(host);
  assert.ok((await save(host, { maxWaitMinutes: 20 })).ok);
  assert.deepEqual(await read(host), { ...before, maxWaitMinutes: 20 });
  assert.ok((await save(host, { graceDays: 14, staffLogMonths: 36 })).ok);
  assert.deepEqual(await read(host), {
    ...before,
    maxWaitMinutes: 20,
    graceDays: 14,
    staffLogMonths: 36,
  });
});

test("every setting has its bounds, and one that does not hold saves none", async () => {
  const host = hosting();
  const before = await read(host);
  for (const [name, bad] of Object.entries({
    requestLogMonths: [0, 61],
    staffLogMonths: [0, 61],
    graceDays: [-1, 366],
    connectionLogDays: [0, 3651],
    accessLogDays: [0, 3651],
    cpuOvercommit: [0.5, 33, "2"],
  }))
    for (const value of bad) {
      const r = await save(host, { maxWaitMinutes: 30, [name]: value });
      assert.ok(!r.ok, `${name} ${value}`);
      assert.equal(r.error.field, name);
    }
  assert.deepEqual(await read(host), before);
  assert.ok((await save(host, { cpuOvercommit: 1.5, graceDays: 0 })).ok);
});

test("nothing given changes nothing and is not logged", async () => {
  const host = hosting();
  assert.ok((await save(host, {})).ok);
  const r = await host.call<Result<Page<StaffActionRow>>>(
    "settings.staff_actions",
    { page: 0 },
  );
  assert.deepEqual(r, { ok: true, value: { rows: [], page: 0, more: false } });
});

test("the settings Deplo does not take leave ours as they were", async () => {
  const host = hosting();
  await host.inside(() => writeKv("settings", { maxWaitMinutes: 15 }));
  const real = host.answers["hosting.settings.write"] as (i: object) => unknown;
  host.answers["hosting.settings.write"] = (input: { op: string }) => {
    if (input.op === "write") throw new Error("down");
    return real(input);
  };
  const r = await save(host, { maxWaitMinutes: 30, graceDays: 3 });
  assert.ok(!r.ok);
  assert.equal((await read(host)).maxWaitMinutes, 15);
});

test("the servers that did not take the new days are named after the save", async (t) => {
  const host = hosting();
  host.deplo.notApplied = ["eu-2", "eu-3"];
  assert.deepEqual(await save(host, { connectionLogDays: 30 }), {
    ok: true,
    value: { notApplied: ["eu-2", "eu-3"] },
  });
  assert.deepEqual(await save(host, { maxWaitMinutes: 20 }), {
    ok: true,
    value: { notApplied: [] },
  });
  const page = await openPage(t, host, "settings");
  await page.set("accessLogDays", "31");
  await page.press("Save");
  assert.match(page.text(), /Saved\. .*eu-2, eu-3/);
  host.deplo.notApplied = [];
  await page.set("accessLogDays", "32");
  await page.press("Save");
  assert.doesNotMatch(page.text(), /eu-2/);
});

test("deleting closed services at once is asked first", async (t) => {
  const host = hosting();
  const { graceDays } = await read(host);
  const page = await openPage(t, host, "settings");
  await page.set("graceDays", "0");
  await page.press("Save");
  assert.equal((await read(host)).graceDays, graceDays);
  await page.press("Cancel");
  await page.press("Save");
  await page.press("Delete at once");
  assert.equal((await read(host)).graceDays, 0);
  // It is 0 already: nothing to ask.
  await page.set("maxWaitMinutes", "20");
  await page.press("Save");
  assert.equal((await read(host)).maxWaitMinutes, 20);
});

test("a skipped step can be brought back from here", async () => {
  const host = hosting();
  await host.call("overview.skip", { step: "email", skipped: true });
  assert.deepEqual((await read(host)).skipped, ["email"]);
});

test("the staff log pages from the newest", async () => {
  const host = hosting();
  await host.inside(async () => {
    for (let i = 0; i < 51; i++)
      await insert("staff_actions", {
        id: `act_${i}`,
        at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        action: "settings.save",
      });
  });
  const page = async (n: number) => {
    const r = await host.call<Result<Page<StaffActionRow>>>(
      "settings.staff_actions",
      { page: n },
    );
    assert.ok(r.ok);
    return [r.value.rows.length, r.value.rows[0]?.id, r.value.more];
  };
  assert.deepEqual(await page(0), [50, "act_50", true]);
  assert.deepEqual(await page(1), [1, "act_0", false]);
});

test("bringing a step back leaves what is being written", async (t) => {
  const host = hosting();
  for (const step of ["email", "brand"])
    await host.call("overview.skip", { step, skipped: true });
  const page = await openPage(t, host, "settings");
  await page.set("maxWaitMinutes", "20");
  await page.press("Bring back");
  assert.equal(page.control("maxWaitMinutes").value, "20");
  assert.deepEqual((await read(host)).skipped, ["email"]);
  await page.press("Bring back");
  assert.equal(page.control("maxWaitMinutes").value, "20");
  assert.doesNotMatch(page.text(), /Skipped steps of/);
});

test("the same number written another way is nothing to save", async (t) => {
  const page = await openPage(t, hosting(), "settings");
  await page.set("cpuOvercommit", "2.50");
  await page.press("Save");
  assert.ok(!page.buttons().includes("Save"));
});
