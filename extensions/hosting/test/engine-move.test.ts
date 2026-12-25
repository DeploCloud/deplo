import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { changePlan, findRoom, lifecycle, move } from "../src/engine";
import { one } from "../src/shared/store";
import type { ServiceRow } from "../src/shared/types";
import {
  anActive,
  everyDeath,
  everyFault,
  type Lab,
  MANAGED,
  PORTS,
  time,
} from "./engine-kit";
import { aProduct } from "./host";

after(() => mock.timers.reset());

const ask = (lab: Lab, to = "srv_2", id = "svc_1") =>
  lab.run(async () => move((await one("services", { id }))!, to, time()));
const start = async (lab: Lab, to?: string) => {
  const r = await ask(lab, to);
  assert.ok(r.ok, !r.ok ? r.error.message : "");
  return r.value;
};
const app = async (lab: Lab) =>
  lab.deplo.apps.get((await lab.service()).app_id!)!;

/** On that server with its addresses there, and nothing left on the other. */
async function on(lab: Lab, server: string, where: string) {
  const s = await lab.service();
  assert.deepEqual(
    [s.state, s.job, s.job_json, s.server_id],
    ["active", null, null, server],
    where,
  );
  const a = await app(lab);
  assert.equal(a.serverId, server, where);
  assert.equal(s.url, a.url, where);
  const ips = await lab.ips();
  assert.equal(ips.length, s.ip_count, where);
  assert.equal(ips.filter((i) => i.main).length, 1, where);
  assert.ok(
    ips.every((i) => i.server_id === server && i.kind === s.ip_kind),
    where,
  );
  const held = lab.held();
  assert.deepEqual(
    held.map((h) => h.id).sort(),
    ips.flatMap((i) => i.assignment_id ?? []).sort(),
    where,
  );
  assert.ok(
    held.every((h) => h.serverId === server),
    where,
  );
  return s;
}

const CASES: Record<string, Partial<ServiceRow>> = {
  "on a shared address": {},
  "with an address of its own": { ip_kind: "dedicated" },
  "that opens ports": { ...PORTS, ip_kind: "dedicated" },
};
/** The real core gives the App another generated address with its server. */
const lab = (sold: Partial<ServiceRow>) => async () => {
  const l = await anActive(sold);
  const go = l.host.answers["apps.move_server"] as (i: unknown) => unknown;
  l.host.answers["apps.move_server"] = (i: {
    appId: string;
    serverId: string;
  }) => {
    const done = go(i);
    l.deplo.apps.get(i.appId)!.url = `https://n8n.${i.serverId}.example.com`;
    return done;
  };
  return l;
};

for (const [name, sold] of Object.entries(CASES)) {
  test(`a move that ends sends the new address: an App ${name}`, async () => {
    const l = await lab(sold)();
    const s = await start(l);
    assert.deepEqual([s.job, s.step, s.state], ["move", "wait", "active"]);
    assert.ok(l.host.calls.length < 45, `${l.host.calls.length}`);
    await l.settle();
    const now = await on(l, "srv_2", name);
    assert.equal(now.url, "https://n8n.srv_2.example.com");
    const told = await l.told();
    assert.deepEqual(
      told.map((t) => t.type),
      ["service.address_changed"],
    );
    const { service } = JSON.parse(told[0].body);
    assert.equal(service.url, now.url);
    assert.deepEqual(
      service.ips.map((i: { address: string }) => i.address),
      [sold.ip_kind ? "198.51.100.11" : "198.51.100.10"],
    );
  });

  test(`a move whose run dies, or whose action fails, ends there or stays: an App ${name}`, async () => {
    let died = true;
    const check = async (l: Lab, where: string) => {
      // Dead before it was written.
      if (
        died &&
        !(await l.told()).length &&
        (await l.service()).server_id === "srv_1"
      ) {
        await on(l, "srv_1", where);
        return;
      }
      if (!(await l.told()).length) {
        await start(l);
        await l.settle();
      }
      await on(l, "srv_2", where);
      assert.deepEqual(
        (await l.told()).map((t) => t.type),
        ["service.address_changed"],
        where,
      );
    };
    const seen = await everyDeath(lab(sold), (l) => ask(l), check);
    assert.ok(seen.includes("apps.move_server"));
    died = false;
    // What is asked before the move is written throws.
    await everyFault(lab(sold), (l) => ask(l), check);
  });

  test(`a move that fails keeps server and IP: an App ${name}`, async () => {
    // Deplo itself puts it back; or leaves it broken on the new server, and it is taken back.
    for (const how of ["rolled back", "left there"] as const) {
      const broken = (l: Lab) => {
        l.ends = (id) => {
          const a = l.deplo.apps.get(id)!;
          if (a.serverId === "srv_1") return "running";
          if (how === "left there") return "error";
          a.serverId = "srv_1";
          return "running";
        };
        return l;
      };
      const check = async (l: Lab, where: string) => {
        const s = await on(l, "srv_1", `${how}, ${where}`);
        assert.equal((await app(l)).status, "running", where);
        assert.deepEqual(await l.told(), [], where);
        return s;
      };
      const l = broken(await lab(sold)());
      const before = (await l.ips())[0].address;
      await start(l);
      await l.settle();
      const s = await check(l, name);
      assert.equal((await l.ips())[0].address, before);
      assert.deepEqual(
        [s.error_code, s.error_owner],
        ["unavailable", "provider"],
      );
      assert.match(s.error_message!, /did not start on the new server/);
      const setup = async () => broken(await lab(sold)());
      await everyDeath(
        setup,
        (x) => ask(x),
        async (x, w) => void (await check(x, w)),
      );
      await everyFault(
        setup,
        (x) => ask(x),
        async (x, w) => void (await check(x, w)),
      );
    }
  });
}

test("who cannot move: a Managed, a stopped service, no server, no room, no address", async () => {
  const no = async (l: Lab, code: string, to?: string) => {
    const before = await l.service();
    const r = await ask(l, to);
    assert.equal(!r.ok && r.error.code, code);
    assert.deepEqual(await l.service(), before);
  };
  await no(await anActive(MANAGED), "only_single_apps");
  const l = await anActive({ ip_kind: "dedicated" });
  await no(l, "server_not_found", "srv_9");
  l.deplo.servers[1].size = { cpuMillis: 8000, memoryMb: 1024, diskGb: 200 };
  await no(l, "no_capacity");
  l.deplo.servers[1].size = { cpuMillis: 8000, memoryMb: 8192, diskGb: 200 };
  l.deplo.servers[1].online = false;
  await no(l, "no_capacity");
  l.deplo.servers[1].online = true;
  l.deplo.pool = l.deplo.pool.filter((p) => p.address !== "198.51.100.11");
  await no(l, "no_capacity");
  assert.ok((await ask(l, "srv_1")).ok, "where it is already");
  assert.equal((await l.service()).job, null);
  await l.run(async () =>
    lifecycle((await one("services", { id: "svc_1" }))!, "suspend", {
      by: "billing",
    }),
  );
  await no(l, "not_in_this_state");
});

test("the team's whole plan needs room on the new server", async () => {
  const l = await anActive({}, { memory_mb: 7000 });
  l.deplo.servers[1].size = { cpuMillis: 8000, memoryMb: 8192, diskGb: 200 };
  const r = await ask(l);
  assert.equal(
    !r.ok && r.error.code,
    "no_capacity",
    "2048 fits, with the 7000 of the other App it does not",
  );
  l.deplo.servers[1].size = { cpuMillis: 8000, memoryMb: 9048, diskGb: 200 };
  assert.ok((await ask(l)).ok);
});

test("while it moves, every change is refused and the reconcile leaves it alone", async () => {
  const l = await lab({})();
  l.ends = () => null;
  await start(l);
  const s = await l.service();
  const life = await l.run(() => lifecycle(s, "suspend", { by: "billing" }));
  const plan = await l.run(() =>
    changePlan(s, aProduct({ id: "x" }), null, time()),
  );
  const again = await ask(l, "srv_1");
  for (const r of [life, plan, again])
    assert.equal(!r.ok && r.error.code, "service_moving");
  for (let i = 0; i < 30; i++) {
    l.tick();
    await l.host.schedule("advance");
    await l.host.schedule("reconcile");
  }
  assert.equal((await l.service()).job, "move", "a copy may take long");
  l.ends = () => "running";
  await l.settle();
  await on(l, "srv_2", "at last");
});

test("a move Deplo refuses, or whose server never answers, gives up and keeps everything", async () => {
  for (const code of ["BAD_INPUT", "UNAVAILABLE"] as const) {
    const l = await anActive({ ...PORTS, ip_kind: "dedicated" });
    l.host.answers["apps.move_server"] = () => {
      throw new DeploError(code, "Not to that one.");
    };
    const r = await ask(l);
    // A no is heard at once; a server that is away is asked again for a while.
    assert.equal(r.ok, code === "UNAVAILABLE");
    await l.settle();
    const s = await on(l, "srv_1", code);
    assert.equal(s.error_message, "Not to that one.");
    assert.equal(
      s.error_code,
      code === "BAD_INPUT" ? "unavailable" : "server_unreachable",
    );
  }
});

test("the App is deleted while it moves: the service is gone", async () => {
  const l = await lab({ ip_kind: "dedicated" })();
  l.ends = () => null;
  await start(l);
  l.deplo.deleteApp((await l.service()).app_id!);
  await l.settle();
  await l.settle(1);
  const s = await l.service();
  assert.equal(s.state, "deleted");
  assert.deepEqual(await l.ips(), []);
  assert.deepEqual(
    (await l.told()).map((t) => t.type),
    ["service.deleted"],
  );
});

test("two moves to the last room: the second waits for no room", async () => {
  const l = await anActive({ ip_kind: "dedicated" });
  await l.order(
    {
      ...(await l.service()),
      id: "svc_9",
      order_id: "9",
      customer_id: "cus_9",
      app_id: null,
      team_id: null,
      state: "provisioning",
      job: "create",
      ready_at: null,
    } as ServiceRow,
    {
      ...(await l.customer()),
      id: "cus_9",
      billing_id: "9",
      email: "9@example.com",
      user_id: null,
      team_id: null,
      user_intent_at: null,
      team_intent_at: null,
    },
  );
  await l.settle();
  assert.equal((await l.service("svc_9")).state, "active");
  l.ends = () => null;
  await start(l);
  const r = await ask(l, "srv_2", "svc_9");
  assert.equal(
    !r.ok && r.error.code,
    "no_capacity",
    "the only address there is promised",
  );
});

test("the room a move is about to take is not sold to another", async () => {
  const l = await anActive();
  l.deplo.servers[1].size = { cpuMillis: 8000, memoryMb: 3000, diskGb: 200 };
  const free = () =>
    l.run(() => findRoom("int_1", null, aProduct({ memory_mb: 2048 }), null));
  l.deplo.servers[0].size = null;
  assert.ok((await free()).ok);
  l.host.answers["apps.move_server"] = () => {
    throw new DeploError("UNAVAILABLE", "Not now.");
  };
  assert.equal((await start(l)).step, "app");
  const r = await free();
  assert.equal(!r.ok && r.error.code, "no_capacity");
});
