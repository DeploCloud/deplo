import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { lifecycle, move } from "../src/engine";
import { one } from "../src/shared/store";
import type { Result, ServiceRow } from "../src/shared/types";
import {
  anActive,
  anOrder,
  everyDeath,
  Lab,
  MANAGED,
  time,
} from "./engine-kit";

after(() => mock.timers.reset());

const OWN = { ip_kind: "dedicated" } as const;
const minutes = async (lab: Lab, n: number) => {
  for (let i = 0; i < n; i++) {
    lab.tick();
    for (const s of ["advance", "reconcile"] as const) {
      await lab.host.schedule(s);
      assert.ok(lab.host.calls.length < 100);
    }
  }
};
const go = (lab: Lab, to = "srv_2") =>
  lab.run(async () => {
    const r = await move((await one("services", { id: "svc_1" }))!, to, time());
    assert.ok(r.ok);
  });
const suspend = async (lab: Lab) => {
  const r = await lab.run(async () =>
    lifecycle((await one("services", { id: "svc_1" }))!, "suspend", {
      by: "billing",
    }),
  );
  assert.ok(r.ok, !r.ok ? r.error.code : "");
};
const told = async (lab: Lab) => (await lab.told()).map((t) => t.type);
const bodies = async (lab: Lab) =>
  (await lab.told()).map((t) => JSON.parse(t.body).service);

for (const gone of [true, false])
  test(`the old server is ${gone ? "taken away" : "off"} while an App leaves it: the service goes on`, async () => {
    const lab = await anActive(OWN);
    await go(lab);
    // Its App is there already, the old address is still to be given back.
    lab.tick();
    if (gone) lab.deplo.removeServer("srv_1");
    else lab.deplo.servers[0].online = false;
    await minutes(lab, 3);
    const s = await lab.service();
    assert.deepEqual(
      [s.state, s.job, s.server_id, s.error_code],
      ["active", null, "srv_2", null],
    );
    assert.deepEqual(await told(lab), ["service.address_changed"]);
    assert.deepEqual(
      (await lab.ips()).map((i) => i.address),
      ["198.51.100.11"],
    );
    await suspend(lab);
    if (gone) return;

    const [owed] = await lab.rows("ip_releases");
    assert.deepEqual(
      [owed.service_id, owed.server_id, owed.address],
      ["svc_1", "srv_1", "203.0.113.11"],
    );
    await minutes(lab, 60 * 6);
    assert.equal((await lab.rows("ip_releases")).length, 1);
    lab.deplo.servers[0].online = true;
    await minutes(lab, 6);
    assert.deepEqual(await lab.rows("ip_releases"), []);
    assert.equal(lab.deplo.holder("srv_1", "203.0.113.11"), undefined);
  });

test("a creation that fails on a server that is off, or gone, says so at once", async () => {
  for (const gone of [true, false]) {
    const lab = new Lab();
    lab.ends = () => "error";
    await lab.order(anOrder(OWN));
    for (let i = 0; !lab.held().length; i++) {
      assert.ok(i < 5);
      await lab.host.schedule("advance");
    }
    if (gone) lab.deplo.removeServer("srv_1");
    else lab.deplo.servers[0].online = false;
    await minutes(lab, 15);
    const s = await lab.service();
    assert.deepEqual([s.state, s.job], ["failed", null], String(gone));
    assert.deepEqual(await told(lab), ["service.failed"]);
  }
});

test("an address owed by one order is not the next one's", async () => {
  const lab = await anActive(OWN);
  await go(lab);
  lab.tick();
  const refuse = lab.host.answers["ip.release"];
  lab.deplo.servers[0].online = false;
  await minutes(lab, 3);
  lab.deplo.servers[0].online = true;
  lab.host.answers["ip.release"] = () => {
    throw new Error("Not now.");
  };
  await lab.seed({
    services: [
      anOrder({ ...OWN, id: "svc_2", order_id: "2", server_id: "srv_1" }),
    ],
  });
  await minutes(lab, 4);
  assert.deepEqual(
    (await lab.ips("svc_2")).map((i) => i.address),
    ["203.0.113.12"],
  );
  lab.host.answers["ip.release"] = refuse;
  await lab.settle();
  assert.deepEqual(
    lab.held().map((h) => h.address),
    ["198.51.100.11", "203.0.113.12"],
  );
});

for (const [name, sold] of [
  ["a single app", OWN],
  ["a Managed", MANAGED],
] as const) {
  test(`after a Deplo move the rows follow the servers' new ids: ${name}`, async () => {
    const lab = await anActive(sold);
    const before = await lab.ips();
    lab.deplo.renameServer("srv_1", "srv_9");
    await minutes(lab, 2);
    const s = await lab.service();
    assert.deepEqual(
      [s.state, s.job, s.server_id, s.error_code],
      ["active", null, "srv_9", null],
    );
    assert.deepEqual(
      await lab.ips(),
      before.map((i) => ({ ...i, server_id: "srv_9" })),
    );
    assert.deepEqual(await told(lab), [], "nothing changed for the customer");
  });

  test(`an address that did not follow is staff's to give again: ${name}`, async () => {
    const lost = async () => {
      const lab = await anActive(sold);
      lab.deplo.renameServer("srv_1", "srv_9");
      lab.deplo.assignments.splice(0);
      return lab;
    };
    // Nothing says where an empty Managed is: it goes where staff give it an address.
    const home = sold === OWN ? "srv_9" : null;
    const check = async (lab: Lab, where: string) => {
      const s = await lab.service();
      assert.deepEqual(
        [s.state, s.job, s.server_id, s.error_code, s.error_owner],
        ["active", null, home, "address_missing", "provider"],
        where,
      );
      const shown = home ? ["203.0.113.10"] : [];
      assert.deepEqual(
        (await lab.ips()).map((i) => i.address),
        shown,
        where,
      );
      assert.deepEqual(lab.held(), [], where);
      assert.deepEqual(await told(lab), ["service.address_changed"], where);
      assert.deepEqual(
        (await bodies(lab))[0].ips.map((i: { address: string }) => i.address),
        shown,
        where,
      );
    };
    const lab = await lost();
    await minutes(lab, 2);
    await check(lab, name);
    if (sold === OWN) {
      const seen = await everyDeath(
        lost,
        (l) => l.host.schedule("reconcile"),
        check,
      );
      assert.ok(seen.includes("ip.history"));
    }
    const given = await lab.host.call<Result<null>>("ips.assign", {
      serverId: "srv_9",
      address: "203.0.113.12",
      serviceId: "svc_1",
    });
    assert.ok(given.ok);
    const s = await lab.service();
    assert.deepEqual([s.error_code, s.server_id], [null, "srv_9"]);
    assert.equal((await lab.ips())[0].given_by, null, "it is the one sold");
    await suspend(lab);
  });
}

test("a server linked again with the same shared address", async () => {
  const lab = await anActive();
  lab.deplo.renameServer("srv_1", "srv_9");
  await minutes(lab, 2);
  const s = await lab.service();
  assert.deepEqual([s.job, s.server_id, s.error_code], [null, "srv_9", null]);
  assert.deepEqual(
    (await lab.ips()).map((i) => [i.address, i.server_id]),
    [["203.0.113.10", "srv_9"]],
  );
  assert.deepEqual(await told(lab), []);
});

test("the last address goes while an App is on its way: staff give one, and nothing stays blocked", async () => {
  const lab = await anActive(OWN);
  await go(lab);
  lab.deplo.pool = lab.deplo.pool.filter((p) => p.address !== "198.51.100.11");
  await minutes(lab, 3);
  const s: ServiceRow = await lab.service();
  assert.deepEqual(
    [s.state, s.job, s.server_id, s.error_code],
    ["active", null, "srv_2", "address_missing"],
  );
  assert.deepEqual(await told(lab), ["service.address_changed"]);
  assert.deepEqual(lab.held(), []);
  await suspend(lab);
});

test("a server that goes while the App is going there: the move is given up", async () => {
  const lab = await anActive({
    template_slug: "minecraft",
    variant_slug: "java",
    ...OWN,
  });
  lab.deplo.servers[1].online = false;
  await lab.run(async () => {
    const s = (await one("services", { id: "svc_1" }))!;
    const r = await move(s, "srv_2", time());
    assert.equal(r.ok, false, "off: it does not start");
  });
  lab.deplo.servers[1].online = true;
  const read = lab.host.answers["ip.pool.read"] as (i: unknown) => unknown;
  let asked = 0;
  lab.host.answers["ip.pool.read"] = (i: { serverId: string }) => {
    if (i.serverId === "srv_2" && ++asked === 2)
      lab.deplo.removeServer("srv_2");
    return read(i);
  };
  await lab.run(async () =>
    move((await one("services", { id: "svc_1" }))!, "srv_2", time()),
  );
  await minutes(lab, 3);
  const s = await lab.service();
  assert.deepEqual([s.state, s.job, s.server_id], ["active", null, "srv_1"]);
  assert.deepEqual(await told(lab), []);
});
