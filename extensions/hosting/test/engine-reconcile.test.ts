import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { call } from "../src/shared/host";
import { all, insert, one, update, writeKv } from "../src/shared/store";
import { lifecycle } from "../src/engine";
import { anActive, everyDeath, Lab, MANAGED, PORTS } from "./engine-kit";
import { aCustomer, aService, anIp, utc } from "./host";

after(() => mock.timers.reset());

const minute = async (lab: Lab, n = 1) => {
  for (let i = 0; i < n; i++) {
    lab.tick();
    await lab.host.schedule("reconcile");
  }
};
const DAY = 24 * 3600_000;

test("reconcile: a service closed by staff, one deleted, one server that does not answer", async () => {
  const lab = await anActive({ ip_kind: "dedicated" });
  const { app_id } = await lab.service();
  await lab.run(() => call("apps.close", { appId: app_id! }));
  await minute(lab, 3);
  let s = await lab.service();
  assert.equal(s.state, "closing");
  assert.equal(utc(s.delete_after), lab.deplo.apps.get(app_id!)!.closesAt);
  let told = await lab.told();
  assert.deepEqual(
    told.map((t) => t.type),
    ["service.state_changed"],
  );
  assert.equal(JSON.parse(told[0].body).service.state, "closing");

  // Deplo does not answer: that is no deletion.
  const read = lab.host.answers["instance.teams.read"];
  for (const code of [
    "UNAVAILABLE",
    "TIMEOUT",
    "INTERNAL",
    "RATE_LIMITED",
  ] as const) {
    lab.host.answers["instance.teams.read"] = () => {
      throw new DeploError(code, "Not now.");
    };
    await minute(lab);
    assert.equal((await lab.service()).state, "closing", code);
  }
  lab.host.answers["instance.teams.read"] = read;

  lab.tick(8 * DAY);
  assert.equal(lab.deplo.apps.size, 0);
  await minute(lab, 3);
  s = await lab.service();
  assert.equal(s.state, "deleted");
  assert.ok(s.deleted_at);
  assert.ok(s.delete_after, "it was expected");
  told = await lab.told();
  assert.deepEqual(
    told.map((t) => t.type),
    ["service.state_changed", "service.deleted"],
  );
  assert.equal(JSON.parse(told[1].body).service.state, "deleted");
  assert.deepEqual(await lab.ips(), []);
  const c = await lab.customer();
  assert.deepEqual([c.team_id, c.user_id, c.activated], [null, null, false]);
});

test("a Managed: suspended by staff with a link, reactivated, then gone without a closing date", async () => {
  const lab = await anActive(MANAGED);
  const { team_id } = await lab.service();
  const teamId = team_id!;
  await lab.run(() =>
    call("teams.suspend", { teamId, payUrl: "https://billing.example.com/1" }),
  );
  await minute(lab);
  let s = await lab.service();
  assert.deepEqual(
    [s.state, s.pay_url],
    ["suspended", "https://billing.example.com/1"],
  );
  assert.equal(utc(s.suspended_at), lab.deplo.teams.get(teamId)!.suspendedAt);
  await lab.run(() => call("teams.reactivate", { teamId }));
  await minute(lab);
  s = await lab.service();
  assert.deepEqual(
    [s.state, s.pay_url, s.suspended_at],
    ["active", null, null],
  );
  lab.deplo.deleteTeam(teamId);
  await minute(lab);
  s = await lab.service();
  assert.deepEqual(
    [s.state, s.delete_after],
    ["deleted", null],
    "the Overview says nobody closed it",
  );
  assert.deepEqual(
    (await lab.told()).map((t) => t.type),
    ["service.state_changed", "service.state_changed", "service.deleted"],
  );
});

test("a Managed whose first App Deplo put on another server is shown there", async () => {
  const lab = await anActive({ ...MANAGED, ip_kind: "shared" });
  const { team_id, server_id } = await lab.service();
  assert.equal(server_id, "srv_1");
  assert.deepEqual(
    (await lab.ips()).map((i) => i.address),
    ["203.0.113.10"],
  );
  await lab.run(() =>
    call("apps.provision_template", {
      teamId: team_id!,
      templateSlug: "n8n",
      serverId: "srv_2",
    }),
  );
  await minute(lab, 3);
  const s = await lab.service();
  assert.deepEqual([s.server_id, s.state], ["srv_2", "active"]);
  assert.deepEqual(
    (await lab.ips()).map((i) => [i.address, i.server_id, i.main]),
    [["198.51.100.10", "srv_2", true]],
  );
  assert.deepEqual(
    (await lab.told()).map((c) => [
      c.type,
      JSON.parse(c.body).service.ips.map((i: { address: string }) => i.address),
    ]),
    [["service.address_changed", ["198.51.100.10"]]],
  );
});

test("one App of two deleted: the other keeps team, account and its own part of the quota", async () => {
  const lab = await anActive({}, { memory_mb: 1024 });
  const { app_id, team_id } = await lab.service();
  lab.deplo.deleteApp(app_id!);
  await minute(lab);
  assert.equal((await lab.service()).state, "deleted");
  assert.equal((await lab.service("svc_2")).state, "active");
  assert.equal(lab.deplo.teams.get(team_id!)!.quota?.memoryMb, 1024);
  const c = await lab.customer();
  assert.equal(c.team_id, team_id);
  assert.ok(c.user_id);
});

test("a customer with another team keeps the account", async () => {
  const lab = await anActive({}, MANAGED);
  lab.deplo.deleteApp((await lab.service()).app_id!);
  await minute(lab);
  const c = await lab.customer();
  assert.equal(c.team_id, null);
  assert.ok(c.user_id);
});

test("a deletion whose run dies is told once, and ends", async () => {
  const seen = await everyDeath(
    async () => {
      const lab = await anActive({ ip_kind: "dedicated" }, { memory_mb: 1024 });
      lab.deplo.deleteApp((await lab.service()).app_id!);
      lab.tick();
      return lab;
    },
    (lab) => lab.host.schedule("reconcile"),
    async (lab, where) => {
      await minute(lab, 2);
      assert.equal((await lab.service()).state, "deleted", where);
      assert.deepEqual(
        (await lab.told()).map((t) => t.type),
        ["service.deleted"],
        where,
      );
      assert.deepEqual(await lab.ips(), [], where);
      const team = [...lab.deplo.teams.values()][0];
      assert.equal(team.quota?.memoryMb, 1024, where);
    },
  );
  assert.ok(seen.includes("storage.delete"));
});

test("the App staff renamed or moved in Deplo: name, address and IP follow, and the billing hears", async () => {
  const lab = await anActive({ ip_kind: "dedicated" });
  const a = lab.deplo.apps.get((await lab.service()).app_id!)!;
  Object.assign(a, { name: "shop", url: "https://shop.example.com" });
  await minute(lab);
  let s = await lab.service();
  assert.deepEqual([s.app_name, s.url], ["shop", "https://shop.example.com"]);
  assert.deepEqual(await lab.told(), []);

  a.serverId = "srv_2";
  await minute(lab);
  await lab.settle();
  s = await lab.service();
  assert.deepEqual([s.server_id, s.job, s.error_code], ["srv_2", null, null]);
  assert.deepEqual(
    (await lab.ips()).map((i) => i.address),
    ["198.51.100.11"],
  );
  assert.deepEqual(
    lab.held().map((h) => h.address),
    ["198.51.100.11"],
  );
  assert.deepEqual(
    (await lab.told()).map((t) => t.type),
    ["service.address_changed"],
  );
});

test("twenty a minute, the oldest first, under the calls of a run even when all are gone", async () => {
  const lab = new Lab();
  const n = 45;
  for (let i = 0; i < n; i++)
    await lab.seed({
      customers: [
        aCustomer({
          id: `cus_${i}`,
          billing_id: `${i}`,
          team_id: `team_${i}`,
          user_id: `usr_${i}`,
        }),
      ],
      services: [
        aService({
          id: `svc_${i}`,
          order_id: `${i}`,
          customer_id: `cus_${i}`,
          team_id: `team_${i}`,
          app_id: `app_${i}`,
        }),
      ],
      service_ips: [anIp({ service_id: `svc_${i}` })],
    });
  for (let i = 0; i < 12; i++) {
    lab.tick();
    await lab.host.schedule("reconcile");
    assert.ok(lab.host.calls.length < 90, `${lab.host.calls.length}`);
  }
  const rows = await lab.run(() => all("services", { state: "deleted" }));
  assert.equal(rows.length, n);
});

/** So many active services, each alone in its team, with nearly all their disk and backups used. */
async function full(n: number): Promise<Lab> {
  const lab = new Lab();
  const { userId: owner } = lab.deplo.addUser({ email: "m@acme.com" });
  for (let i = 0; i < n; i++) {
    const { teamId, appId } = await lab.run(async () => {
      const { teamId } = await call("teams.provision", {
        name: `Customer ${i}`,
        ownerUserId: owner,
        preset: "one_app",
        deleteWhenEmpty: true,
      });
      const { id: appId } = await call("apps.provision_template", {
        teamId,
        templateSlug: "n8n",
        variantSlug: "small",
      });
      return { teamId, appId };
    });
    await lab.seed({
      customers: [
        aCustomer({ id: `cus_${i}`, billing_id: `${i}`, team_id: teamId }),
      ],
      services: [
        aService({
          id: `svc_${i}`,
          order_id: `${i}`,
          customer_id: `cus_${i}`,
          team_id: teamId,
          app_id: appId,
          disk_gb: 10,
          backup_gb: 10,
        }),
      ],
    });
    lab.deplo.appUsage.set(appId, { ...NOTHING, diskBytes: 9 * GB });
    lab.deplo.backupBytes.set(teamId, 9 * GB);
  }
  return lab;
}
const GB = 1024 ** 3;
const NOTHING = {
  cpuMillis: null,
  memoryBytes: null,
  trafficInBytes: 0,
  trafficOutBytes: 0,
  sampledAt: null,
};

test("a full App in a team that is not full is warned once a month, with no event from Deplo", async () => {
  const lab = await anActive({ disk_gb: 10 }, { disk_gb: 10 });
  const { app_id } = await lab.service();
  lab.deplo.appUsage.set(app_id!, { ...NOTHING, diskBytes: 7 * GB });
  await minute(lab);
  assert.deepEqual(await lab.told("service.usage_warning"), []);
  lab.deplo.appUsage.set(app_id!, { ...NOTHING, diskBytes: 9 * GB });
  await minute(lab, 3);
  const [told, ...more] = await lab.told("service.usage_warning");
  assert.equal(more.length, 0);
  assert.equal(told.service_id, "svc_1");
  assert.deepEqual(JSON.parse(told.body).warning, {
    resource: "disk",
    used_mb: 9216,
    sold_mb: 10240,
  });
  lab.tick(10 * DAY);
  await minute(lab);
  assert.equal((await lab.told("service.usage_warning")).length, 2);
});

test("many services fill up at once: all are warned, under the calls of a run", async () => {
  const n = 25;
  const lab = await full(n);
  let most = 0;
  for (let i = 0; i < 6; i++) {
    await minute(lab);
    most = Math.max(most, lab.host.calls.length);
  }
  assert.ok(most < 100, `${most}`);
  assert.equal((await lab.told("service.usage_warning")).length, 2 * n);
  await minute(lab);
  const seen = lab.host.calls.filter((c) => c.action === "usage.read").length;
  assert.equal(seen, 20, "who was warned costs no more than the others");
});

test("a usage that cannot be read takes nothing else away", async () => {
  const lab = await anActive();
  lab.host.answers["usage.read"] = () => {
    throw new DeploError("TIMEOUT", "Not now.");
  };
  const { app_id } = await lab.service();
  lab.deplo.apps.get(app_id!)!.name = "shop";
  await minute(lab);
  assert.equal((await lab.service()).app_name, "shop");
});

test("one that cannot be read does not keep the others from their turn", async () => {
  const lab = await anActive({}, MANAGED);
  const bad = (await lab.service()).team_id;
  const read = lab.host.answers["instance.teams.read"] as (i: {
    teamId?: string;
  }) => unknown;
  lab.host.answers["instance.teams.read"] = (i: { teamId?: string }) => {
    if (i.teamId === bad) throw new DeploError("INTERNAL", "Broken.");
    return read(i);
  };
  const { team_id } = await lab.service("svc_2");
  await lab.run(() => call("teams.suspend", { teamId: team_id! }));
  await minute(lab);
  assert.equal((await lab.service("svc_2")).state, "suspended");
  assert.equal((await lab.service()).state, "active");
});

test("a row that breaks the look does not keep the others from their turn", async () => {
  for (const job_json of ["{", '{"op":{']) {
    const lab = await anActive({}, MANAGED);
    await lab.run(() => update("services", { id: "svc_1" }, { job_json }));
    const { team_id } = await lab.service("svc_2");
    await lab.run(() => call("teams.suspend", { teamId: team_id! }));
    await minute(lab);
    assert.equal((await lab.service("svc_2")).state, "suspended", job_json);
  }
});

test("a service somebody is working on is left to them", async () => {
  const lab = await anActive();
  lab.deplo.deleteApp((await lab.service()).app_id!);
  const until = new Date(Date.now() + 10 * 60_000).toISOString();
  await lab.run(() =>
    update(
      "services",
      { id: "svc_1" },
      { lease_until: until, lease_token: "x" },
    ),
  );
  await minute(lab);
  assert.equal((await lab.service()).state, "active");
});

test("the logs go after the months of the settings", async () => {
  const lab = new Lab();
  const back = (days: number) =>
    new Date(Date.now() - days * DAY).toISOString();
  await lab.run(async () => {
    await writeKv("settings", { staffLogMonths: 1 });
    for (const [id, days] of [
      ["new", 20],
      ["old", 40],
    ] as const) {
      await insert("staff_actions", { id, at: back(days), action: "x" });
      await insert("billing_requests", {
        id,
        at: back(days),
        method: "GET",
        path: "/",
        status: 200,
      });
    }
    await insert("billing_requests", {
      id: "ancient",
      at: back(400),
      method: "GET",
      path: "/",
      status: 200,
    });
    for (const [state, days] of [
      ["delivered", 20],
      ["delivered", 400],
      ["failed", 400],
      ["queued", 400],
    ] as const)
      await insert("callbacks", {
        id: `${state} ${days}`,
        integration_id: "int_1",
        type: "service.ready",
        body: "",
        state,
        created_at: back(days),
        expires_at: back(days - 1),
      });
  });
  await minute(lab);
  await lab.run(async () => {
    assert.deepEqual(
      (await all("staff_actions")).map((r) => r.id),
      ["new"],
    );
    assert.deepEqual((await all("billing_requests")).map((r) => r.id).sort(), [
      "new",
      "old",
    ]);
    assert.deepEqual((await all("callbacks")).map((r) => r.id).sort(), [
      "delivered 20",
      "queued 400",
    ]);
    assert.equal(await one("services", { id: "x" }), null);
  });
});

test("changes that Deplo cannot end do not stop the look at the others, and each gets its turn", async () => {
  const lab = await anActive({}, ...Array(6).fill({ memory_mb: 512 }));
  const suspend = lab.host.answers["apps.suspend"] as (i: unknown) => unknown;
  const asked = new Set<string>();
  lab.host.answers["apps.suspend"] = (i: { appId: string }) => {
    asked.add(i.appId);
    throw new DeploError("UNAVAILABLE", "Not now.");
  };
  for (let n = 1; n <= 6; n++)
    await lab.run(async () => {
      const s = (await one("services", { id: `svc_${n}` }))!;
      const r = await lifecycle(s, "suspend", { by: "billing" });
      assert.equal(!r.ok && r.error.code, "server_unreachable");
    });
  asked.clear();
  lab.deplo.deleteApp((await lab.service("svc_7")).app_id!);
  await minute(lab, 2);
  assert.equal((await lab.service("svc_7")).state, "deleted");
  await minute(lab, 2);
  assert.equal(asked.size, 6, "each one was tried again");
  lab.host.answers["apps.suspend"] = suspend;
  await minute(lab, 3);
  for (let n = 1; n <= 6; n++) {
    const s = await lab.service(`svc_${n}`);
    assert.deepEqual([s.state, s.job_json], ["suspended", null]);
    assert.ok(lab.deplo.apps.get(s.app_id!)!.suspendedAt);
  }
});

/** Staff take the address away in Deplo's own pages. */
const release = (lab: Lab, address: string) =>
  lab.run(() =>
    call("ip.release", {
      assignmentId: lab.held().find((h) => h.address === address)!.id,
    }),
  );
const own = { ip_kind: "dedicated" } as const;
const ipsTold = async (lab: Lab) =>
  (await lab.told("service.address_changed")).map((t) =>
    JSON.parse(t.body).service.ips.map((i: { address: string }) => i.address),
  );

test("an address released in Deplo's pages is no longer the customer's", async () => {
  const lab = await anActive(own);
  await release(lab, "203.0.113.11");
  // Each server has its minute.
  await minute(lab, 2);
  const s = await lab.service();
  assert.deepEqual(
    [s.state, s.error_code, s.error_owner],
    ["active", "address_missing", "provider"],
  );
  assert.deepEqual(
    (await lab.ips()).map((i) => [i.address, i.kind, i.main]),
    [["203.0.113.10", "shared", true]],
    "the App answers on the shared one",
  );
  assert.deepEqual(await ipsTold(lab), [["203.0.113.10"]]);
  await minute(lab, 5);
  assert.equal((await lab.told()).length, 1);
});

test("of the two addresses of a Managed the main goes: the other takes its place", async () => {
  const lab = await anActive({ ...MANAGED, ip_count: 2 });
  await release(lab, (await lab.ips())[0].address);
  await minute(lab, 2);
  const [left, ...more] = await lab.ips();
  assert.deepEqual([left.address, left.main, more], ["203.0.113.12", true, []]);
  assert.equal((await lab.service()).error_code, "address_missing");
  assert.deepEqual(await ipsTold(lab), [["203.0.113.12"]]);
});

test("released and given back to the same App: the row follows, and nobody hears", async () => {
  const lab = await anActive(own);
  const s = await lab.service();
  await release(lab, "203.0.113.11");
  await lab.run(() =>
    call("ip.assign", {
      serverId: "srv_1",
      address: "203.0.113.11",
      teamId: s.team_id!,
      appId: s.app_id!,
    }),
  );
  await minute(lab, 2);
  assert.equal((await lab.ips())[0].assignment_id, lab.held()[0].id);
  assert.equal((await lab.service()).error_code, null);
  assert.deepEqual(await lab.told(), []);
});

test("the address the team held for a deleted App is free again", async () => {
  const lab = await anActive({ ...PORTS, ...own }, {});
  assert.equal(lab.held()[0].appId, null, "it is the team's");
  lab.deplo.deleteApp((await lab.service()).app_id!);
  await minute(lab);
  assert.equal((await lab.service()).state, "deleted");
  assert.equal((await lab.service("svc_2")).state, "active");
  assert.deepEqual(lab.held(), []);
});
