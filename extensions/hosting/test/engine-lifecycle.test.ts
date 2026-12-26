import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { changePlan, lifecycle, move } from "../src/engine";
import { dataOf } from "../src/engine/run";
import { call } from "../src/shared/host";
import { one, update } from "../src/shared/store";
import type { LifecycleOp, ServiceRow, State } from "../src/shared/types";
import { DeploError } from "@deplocloud/sdk/test";
import {
  anActive,
  everyDeath,
  everyFault,
  Lab,
  MANAGED,
  time,
} from "./engine-kit";
import { aProduct, utc } from "./host";

after(() => mock.timers.reset());

type Opts = { by: "billing" | "staff"; payUrl?: string | null };
const change = (
  lab: Lab,
  op: LifecycleOp,
  opts: Opts = { by: "billing" },
  id = "svc_1",
) => lab.run(async () => lifecycle((await one("services", { id }))!, op, opts));
async function done(
  lab: Lab,
  op: LifecycleOp,
  opts?: Opts,
): Promise<ServiceRow> {
  const r = await change(lab, op, opts);
  assert.ok(r.ok, `${op}: ${!r.ok && r.error.message}`);
  return r.value;
}
/** What Deplo holds: the App of a single app, the team of a Managed. */
const thing = async (lab: Lab) => {
  const s = await lab.service();
  return s.mode === "app"
    ? lab.deplo.apps.get(s.app_id!)!
    : lab.deplo.teams.get(s.team_id!)!;
};
/** A service without the times of its next look. */
const settled = (s: ServiceRow) => ({
  ...s,
  suspended_at: utc(s.suspended_at),
  delete_after: utc(s.delete_after),
  deleted_at: utc(s.deleted_at),
  checked_at: 0,
  next_run_at: 0,
});
const PAY = "https://billing.example.com/invoices/1";

for (const [mode, sold] of [
  ["a single app", {}],
  ["a Managed", MANAGED],
] as const) {
  test(`suspend, reactivate, close, cancel: twice is once: ${mode}`, async () => {
    const lab = await anActive(sold);
    const twice = async (op: LifecycleOp, opts?: Opts) => {
      const first = await done(lab, op, opts);
      lab.tick(1000);
      const second = await done(lab, op);
      assert.deepEqual(settled(second), settled(first), op);
      const { state } = await lab.service();
      assert.equal(state, first.state);
      return first;
    };
    const stopped = await twice("suspend", { by: "billing", payUrl: PAY });
    assert.equal(stopped.state, "suspended");
    assert.ok(stopped.suspended_at);
    assert.equal(stopped.pay_url, PAY);
    assert.equal((await thing(lab)).suspendedPayUrl, PAY);

    const back = await twice("reactivate");
    assert.deepEqual(
      [back.state, back.suspended_at, back.pay_url],
      ["active", null, null],
    );
    assert.equal((await thing(lab)).suspendedAt, null);

    const closing = await twice("close");
    assert.equal(closing.state, "closing");
    assert.equal(closing.delete_after, (await thing(lab)).closesAt);

    const kept = await twice("cancel_close");
    assert.deepEqual([kept.state, kept.delete_after], ["suspended", null]);
    assert.ok(kept.suspended_at);
    assert.equal((await thing(lab)).closesAt, null);

    assert.equal((await done(lab, "reactivate")).state, "active");
    assert.equal((await thing(lab)).suspendedAt, null);
    const team = lab.deplo.teams.get((await lab.service()).team_id!)!;
    assert.deepEqual(
      [team.suspendedAt, team.closesAt],
      [null, null],
      "the team starts again too",
    );
    const other = mode === "a Managed" ? "apps.suspend" : "teams.suspend";
    assert.equal(
      lab.did.get(other),
      undefined,
      "each mode has its own actions",
    );
    assert.deepEqual(await lab.told(), [], "the billing knows what it asked");
  });

  test(`a change whose run dies, or whose action fails, is finished by the next minutes: ${mode}`, async () => {
    const steps: [LifecycleOp, LifecycleOp[], State][] = [
      ["suspend", [], "suspended"],
      ["reactivate", ["suspend"], "active"],
      ["close", [], "closing"],
      ["cancel_close", ["close"], "suspended"],
      ["reactivate", ["close", "cancel_close"], "active"],
    ];
    for (const [op, before, state] of steps) {
      const setup = async () => {
        const lab = await anActive(sold);
        for (const b of before) await done(lab, b);
        return lab;
      };
      const ask = (lab: Lab) =>
        change(lab, op, {
          by: "staff",
          payUrl: op === "suspend" ? PAY : undefined,
        });
      let whole = true;
      const check = async (lab: Lab, where: string) => {
        const s = await lab.service();
        const real = await thing(lab);
        // Dead before it was written: nobody was told yes, and nothing has changed.
        if (whole && s.state !== state && !(await lab.told()).length) {
          await done(lab, op, { by: "staff" });
          return;
        }
        assert.equal(s.state, state, `${op}, ${where}`);
        assert.equal(dataOf(s).op, undefined, `${op}, ${where}`);
        assert.equal(
          real.suspendedAt === null,
          state === "active",
          `${op}, ${where}`,
        );
        assert.equal(utc(s.delete_after), real.closesAt, `${op}, ${where}`);
        assert.equal(s.pay_url, real.suspendedPayUrl, `${op}, ${where}`);
        const told = await lab.told();
        assert.deepEqual(
          told.map((t) => t.type),
          ["service.state_changed"],
          `${op}, ${where}`,
        );
        assert.equal(
          JSON.parse(told[0].body).service.state,
          state,
          `${op}, ${where}`,
        );
      };
      await everyDeath(setup, ask, check);
      whole = false;
      const seen = await everyFault(setup, ask, check);
      assert.ok(seen.length >= 2, op);
    }
  });
}

test("the pay link: kept when it is not said, changed when it is, taken away by null", async () => {
  const lab = await anActive();
  const link = async (opts: Opts) => {
    const s = await done(lab, "suspend", opts);
    assert.equal(s.pay_url, (await thing(lab)).suspendedPayUrl);
    return s.pay_url;
  };
  assert.equal(await link({ by: "billing", payUrl: PAY }), PAY);
  assert.equal(await link({ by: "billing" }), PAY);
  assert.equal(await link({ by: "billing", payUrl: `${PAY}2` }), `${PAY}2`);
  assert.equal(await link({ by: "billing", payUrl: null }), null);
});

test("what each change answers in each state, as the API says", async () => {
  const is = async (state: State | "moving", op: LifecycleOp) => {
    const lab = await anActive();
    if (state === "suspended" || state === "closing")
      await done(lab, state === "closing" ? "close" : "suspend");
    else if (state === "moving")
      await lab.run(() => update("services", { id: "svc_1" }, { job: "move" }));
    else if (state !== "active")
      await lab.run(() =>
        update(
          "services",
          { id: "svc_1" },
          {
            state,
            job: state === "provisioning" ? "create" : null,
            app_id: state === "failed" ? null : undefined,
          },
        ),
      );
    const r = await change(lab, op);
    return r.ok ? r.value.state : r.error.code;
  };
  const table: Record<LifecycleOp, Record<string, string>> = {
    suspend: {
      provisioning: "service_not_ready",
      active: "suspended",
      suspended: "suspended",
      closing: "service_closed",
      deleted: "service_closed",
      failed: "service_failed",
      moving: "service_moving",
    },
    reactivate: {
      provisioning: "service_not_ready",
      active: "active",
      suspended: "active",
      closing: "service_closed",
      deleted: "service_closed",
      failed: "service_failed",
      moving: "service_moving",
    },
    close: {
      provisioning: "service_not_ready",
      active: "closing",
      suspended: "closing",
      closing: "closing",
      deleted: "deleted",
      failed: "deleted",
      moving: "service_moving",
    },
    cancel_close: {
      provisioning: "service_not_ready",
      active: "service_not_closing",
      suspended: "suspended",
      closing: "suspended",
      deleted: "service_closed",
      failed: "service_failed",
      moving: "service_moving",
    },
  };
  for (const [op, row] of Object.entries(table))
    for (const [state, answer] of Object.entries(row))
      assert.equal(
        await is(state as State, op as LifecycleOp),
        answer,
        `${op} when ${state}`,
      );
});

test("only staff's own changes are told, once each", async () => {
  const lab = await anActive();
  await done(lab, "suspend", { by: "staff" });
  await done(lab, "suspend", { by: "staff" });
  await done(lab, "reactivate", { by: "staff" });
  await done(lab, "suspend");
  await done(lab, "reactivate");
  lab.tick(1000);
  await done(lab, "suspend", { by: "staff" });
  const told = await lab.told();
  assert.deepEqual(
    told.map((t) => t.type),
    Array(3).fill("service.state_changed"),
  );
});

for (const [mode, sold] of [
  ["a single app", {}],
  ["a Managed", MANAGED],
] as const) {
  /** What staff do in Deplo's own pages, that nobody tells us. */
  const inDeplo = async (lab: Lab) => {
    (await thing(lab)).suspendedAt = new Date().toISOString();
  };
  const no = async (lab: Lab, where: string) => {
    const r = await change(lab, "reactivate");
    assert.deepEqual(
      !r.ok && [r.error.code, r.error.owner],
      ["suspended_by_staff", "provider"],
      where,
    );
    assert.ok((await thing(lab)).suspendedAt, `${where}: it stays stopped`);
  };
  const ways: Record<string, (lab: Lab) => Promise<unknown>> = {
    "from our pages": (lab) => done(lab, "suspend", { by: "staff" }),
    "from Deplo's, and seen": async (lab) => {
      await inDeplo(lab);
      lab.tick();
      await lab.host.schedule("reconcile");
      assert.equal((await lab.service()).state, "suspended");
    },
    "from Deplo's, and not seen yet": inDeplo,
    "after the billing": async (lab) => {
      await done(lab, "suspend");
      await done(lab, "suspend", { by: "staff" });
    },
    "before the billing": async (lab) => {
      await done(lab, "suspend", { by: "staff" });
      await done(lab, "suspend", { by: "billing", payUrl: PAY });
    },
    "in Deplo, just before the billing": async (lab) => {
      await inDeplo(lab);
      await done(lab, "suspend");
    },
    "and the billing closed and thought again": async (lab) => {
      await done(lab, "suspend", { by: "staff" });
      await done(lab, "close");
      await done(lab, "cancel_close");
    },
  };
  test(`what staff suspended only staff start again: ${mode}`, async () => {
    for (const [where, suspend] of Object.entries(ways)) {
      const lab = await anActive(sold);
      await suspend(lab);
      await no(lab, where);
      lab.tick();
      await lab.host.schedule("reconcile");
      await no(lab, `${where}, a minute later`);
      const back = await done(lab, "reactivate", { by: "staff" });
      assert.deepEqual([back.state, back.suspended_by], ["active", null]);
      await done(lab, "suspend");
      assert.equal((await done(lab, "reactivate")).state, "active", where);
      assert.equal((await thing(lab)).suspendedAt, null, where);
    }
  });
}

test("the App of a customer with two stops alone", async () => {
  const lab = await anActive({}, {});
  const other = await lab.service("svc_2");
  await done(lab, "close");
  const team = lab.deplo.teams.get(other.team_id!)!;
  assert.deepEqual([team.closesAt, team.suspendedAt], [null, null]);
  assert.equal(lab.deplo.apps.get(other.app_id!)!.suspendedAt, null);
  await done(lab, "cancel_close");
  await done(lab, "reactivate");
  assert.equal((await thing(lab)).suspendedAt, null);
});

test("a reactivation does not undo a team staff stopped whole", async () => {
  const lab = await anActive({}, {});
  await done(lab, "suspend");
  const s = await lab.service();
  await lab.run(() => call("teams.suspend", { teamId: s.team_id! }));
  const r = await change(lab, "reactivate");
  assert.equal(!r.ok && r.error.code, "suspended_by_staff");
  assert.match(!r.ok ? r.error.message : "", /whole team suspended/);
  assert.ok(lab.deplo.teams.get(s.team_id!)!.suspendedAt);
  assert.equal((await lab.service()).state, "suspended");
  assert.equal(
    (await lab.service()).job_json,
    null,
    "it is not tried again behind their back",
  );
});

test("a reactivation finished a minute later does not undo what staff stopped in between", async () => {
  const cases = [
    [{}, "apps.reactivate", "apps.suspend"],
    [{}, "apps.reactivate", "teams.suspend"],
    [MANAGED, "teams.reactivate", "teams.suspend"],
  ] as const;
  for (const reached of [true, false])
    for (const [sold, action, stop] of cases) {
      const where = `${action}, ${stop}, ${reached}`;
      const lab = await anActive(sold);
      const s = await lab.service();
      await done(lab, "suspend");
      const answer = lab.host.answers[action] as (i: unknown) => unknown;
      lab.host.answers[action] = (i: unknown) => {
        if (reached) answer(i);
        throw new DeploError("UNAVAILABLE", "The answer was lost.");
      };
      const r = await change(lab, "reactivate");
      assert.equal(!r.ok && r.error.code, "server_unreachable", where);
      lab.host.answers[action] = answer;
      lab.tick(1000);
      const team = lab.deplo.teams.get(s.team_id!)!;
      const stopped = () =>
        stop === "teams.suspend" ? team : lab.deplo.apps.get(s.app_id!)!;
      if (stop === "apps.suspend" && !reached)
        await lab.run(() => call("apps.reactivate", { appId: s.app_id! }));
      if (stopped().suspendedAt)
        await lab.run(() => call("teams.reactivate", { teamId: s.team_id! }));
      await lab.run(() =>
        stop === "teams.suspend"
          ? call(stop, { teamId: s.team_id! })
          : call(stop, { appId: s.app_id! }),
      );
      lab.tick();
      await lab.host.schedule("reconcile");
      assert.ok(stopped().suspendedAt, where);
      const { state, job_json } = await lab.service();
      assert.deepEqual([state, job_json], ["suspended", null], where);
      const again = await change(lab, "reactivate");
      assert.equal(!again.ok && again.error.code, "suspended_by_staff", where);
    }
});

test("the only App of a customer: the billing does not start again a team staff stopped whole", async () => {
  const ways: Record<string, (lab: Lab, teamId: string) => Promise<unknown>> = {
    "after the billing's own stop": async (lab, teamId) => {
      await done(lab, "suspend");
      await lab.run(() => call("teams.suspend", { teamId }));
    },
    "and the billing closed and thought again": async (lab, teamId) => {
      await done(lab, "suspend");
      await lab.run(() => call("teams.suspend", { teamId }));
      await done(lab, "close");
      await done(lab, "cancel_close");
    },
    "after a closure that ended well": async (lab, teamId) => {
      await done(lab, "close");
      await done(lab, "cancel_close");
      await done(lab, "reactivate");
      await done(lab, "suspend");
      lab.tick(1000);
      await lab.run(() => call("teams.suspend", { teamId }));
    },
  };
  for (const [where, stop] of Object.entries(ways)) {
    const lab = await anActive();
    const { team_id } = await lab.service();
    await stop(lab, team_id!);
    const r = await change(lab, "reactivate");
    assert.equal(!r.ok && r.error.code, "suspended_by_staff", where);
    assert.ok(lab.deplo.teams.get(team_id!)!.suspendedAt, where);
    const back = await done(lab, "reactivate", { by: "staff" });
    assert.equal(back.state, "active", where);
    assert.equal(lab.deplo.teams.get(team_id!)!.suspendedAt, null, where);
  }
});

test("a closure cancelled in a team staff stopped whole does not make that stop the billing's", async () => {
  const lab = await anActive({}, {});
  const { team_id, app_id } = await lab.service();
  const stopped = async () => {
    await done(lab, "close");
    await change(lab, "suspend", undefined, "svc_2");
    lab.tick(1000);
    await lab.run(() => call("teams.suspend", { teamId: team_id! }));
  };
  const refused = async () => {
    const r = await change(lab, "reactivate");
    assert.equal(!r.ok && r.error.code, "suspended_by_staff");
    assert.ok(lab.deplo.teams.get(team_id!)!.suspendedAt);
  };
  await stopped();
  await done(lab, "cancel_close");
  await refused();

  await lab.run(() => call("teams.reactivate", { teamId: team_id! }));
  await stopped();
  await lab.run(() => call("apps.cancel_close", { appId: app_id! }));
  lab.tick();
  await lab.host.schedule("reconcile");
  await refused();
});

test("a team that stopped with its last App starts again for the billing, whoever cancelled the closure", async () => {
  const lab = await anActive({}, {});
  await done(lab, "close");
  await change(lab, "close", undefined, "svc_2");
  const { team_id, app_id } = await lab.service();
  const team = lab.deplo.teams.get(team_id!)!;
  assert.ok(team.closesAt);
  await lab.run(() => call("apps.cancel_close", { appId: app_id! }));
  lab.tick();
  await lab.host.schedule("reconcile");
  await change(lab, "cancel_close", undefined, "svc_2");
  assert.ok(team.suspendedAt);
  assert.equal((await done(lab, "reactivate")).state, "active");
  assert.equal(team.suspendedAt, null);
  assert.ok((await change(lab, "reactivate", undefined, "svc_2")).ok);
  assert.equal((await lab.service("svc_2")).job_json, null);
});

test("a service gone from Deplo: a close is done, another change says it is closed", async () => {
  for (const op of ["close", "suspend"] as const) {
    const lab = await anActive();
    lab.deplo.deleteApp((await lab.service()).app_id!);
    const r = await change(lab, op);
    if (op === "close") assert.equal(r.ok && r.value.state, "deleted");
    else assert.equal(!r.ok && r.error.code, "service_closed");
    assert.equal((await lab.service()).state, "deleted");
    assert.deepEqual(
      (await lab.told()).map((t) => t.type),
      ["service.deleted"],
    );
    const c = await lab.customer();
    assert.deepEqual([c.team_id, c.user_id], [null, null]);
  }
});

for (const [code, message, ...told] of [
  [
    "UNAVAILABLE",
    "server-1 does not answer.",
    "server_unreachable",
    "provider",
  ],
  ["TIMEOUT", "Deplo is still working on this.", "unavailable", "deplo"],
] as const)
  test(`${message} The change is refused for now, and still ends`, async () => {
    const lab = await anActive();
    const suspend = lab.host.answers["apps.suspend"] as (i: unknown) => unknown;
    lab.host.answers["apps.suspend"] = () => {
      throw new DeploError(code, message);
    };
    const r = await change(lab, "suspend", { by: "billing", payUrl: PAY });
    assert.ok(!r.ok);
    assert.deepEqual(
      [r.error.code, r.error.owner, r.error.retryAfter],
      [...told, 30],
    );
    lab.host.answers["apps.suspend"] = suspend;
    await lab.settle(1);
    assert.equal((await thing(lab)).suspendedPayUrl, PAY);
    assert.deepEqual(await lab.told(), [], "asked by the billing");
  });

test("a change waits for a run that is working on the service", async () => {
  const lab = await anActive();
  await lab.run(() =>
    update(
      "services",
      { id: "svc_1" },
      {
        lease_token: "x",
        lease_until: new Date(Date.now() + 9_000).toISOString(),
      },
    ),
  );
  const r = await change(lab, "suspend");
  assert.deepEqual(!r.ok && [r.error.code, r.error.owner, r.error.retryAfter], [
    "unavailable",
    "deplo",
    30,
  ]);
  assert.equal((await thing(lab)).suspendedAt, null);
});

test("a change asked again after a lost answer is the same change: told once, and still staff's", async () => {
  const lab = await anActive();
  lab.failNth(1, true);
  const ask = () => change(lab, "suspend", { by: "staff" });
  assert.ok(!(await ask()).ok);
  assert.ok((await ask()).ok);
  await lab.settle(2);
  assert.deepEqual(
    (await lab.told()).map((t) => t.type),
    ["service.state_changed"],
  );
});

const LARGE = aProduct({ id: "n8n-large", memory_mb: 4096 });

/** Staff handed the App over to another company, in Deplo's own pages. */
const handOver = async (lab: Lab) => {
  const { deplo } = lab;
  const { app_id } = await lab.service();
  const { userId } = deplo.addUser({ email: "anna@example.com" });
  const { teamId } = await lab.run(() =>
    call("teams.provision", {
      name: "Anna",
      ownerUserId: userId,
      preset: "one_app",
      deleteWhenEmpty: true,
    }),
  );
  const app = deplo.apps.get(app_id!)!;
  const from = app.teamId;
  app.teamId = teamId;
  return { app, from };
};
const minutes = async (lab: Lab, n = 2) => {
  for (let i = 0; i < n; i++) {
    lab.tick();
    await lab.host.schedule("reconcile");
  }
};

test("an App handed over to another team: the service lives, the billing hears nothing, staff see it", async () => {
  const lab = await anActive();
  const { app, from } = await handOver(lab);
  await minutes(lab);
  let s = await lab.service();
  assert.deepEqual(
    [s.state, s.error_code, s.error_owner],
    ["active", "app_in_another_team", "provider"],
  );
  assert.deepEqual(await lab.told(), []);

  app.teamId = from;
  await minutes(lab);
  s = await lab.service();
  assert.deepEqual([s.state, s.error_code], ["active", null]);

  // Its old team went with it.
  await handOver(lab);
  lab.deplo.deleteTeam(from);
  await minutes(lab);
  assert.equal((await lab.service()).state, "active");
  assert.deepEqual(await lab.told(), []);

  lab.deplo.deleteApp(app.id);
  await minutes(lab);
  assert.equal((await lab.service()).state, "deleted");
});

test("an App of another customer is not touched, before the reconcile sees it and after", async () => {
  for (const seen of [false, true]) {
    const lab = await anActive();
    const { app } = await handOver(lab);
    if (seen) await minutes(lab);
    const s = await lab.service();
    const asked = [
      () => lifecycle(s, "suspend", { by: "billing" }),
      () => lifecycle(s, "close", { by: "billing" }),
      () => lifecycle(s, "suspend", { by: "staff" }),
      () => changePlan(s, LARGE, null, time()),
      () => move(s, "srv_2", time()),
    ];
    for (const ask of asked) {
      const r = await lab.run<{ ok: boolean; error?: { code: string } }>(ask);
      assert.equal(r.error?.code, "app_in_another_team", String(ask));
      assert.equal((await lab.service()).state, "active");
    }
    assert.deepEqual([app.suspendedAt, app.closesAt], [null, null]);
    assert.deepEqual(await lab.told(), []);
    assert.deepEqual(app.resources, { cpuMilli: 1000, memoryMb: 2048 });

    // Staff decide: the service ends, and the App stays where it is.
    const closed = await done(lab, "close", { by: "staff" });
    assert.equal(closed.state, "deleted");
    assert.ok(closed.delete_after, "it is not one that vanished");
    assert.ok(lab.deplo.apps.has(app.id));
    assert.equal(app.suspendedAt, null);
    const told = await lab.told();
    assert.deepEqual(
      told.map((t) => t.type),
      ["service.deleted"],
    );
  }
});

/** A creation that failed, as the cleanup leaves it, with Anna's click on Close. */
const failedOrder = async () => {
  const lab = new Lab();
  lab.ends = () => "error";
  await lab.order();
  await lab.settle();
  assert.equal((await lab.service()).state, "failed");
  lab.did.clear();
  return lab;
};
const clicks = (lab: Lab) =>
  lab.host.call<{ ok: boolean; error?: { code: string } }>(
    "services.lifecycle",
    { serviceId: "svc_1", op: "close" },
    { userId: "usr_anna", name: "Anna" },
  );

test("staff close a creation that failed: told and logged once, whatever happens to the run", async () => {
  const closed = async (lab: Lab, where: string) => {
    if ((await lab.service()).state === "failed") await clicks(lab);
    await lab.settle();
    const s = await lab.service();
    assert.deepEqual([s.state, s.job_json], ["deleted", null], where);
    assert.ok(s.deleted_at, where);
    assert.deepEqual(
      (await lab.told()).map((t) => t.type).sort(),
      ["service.deleted", "service.failed"],
      where,
    );
    assert.deepEqual(
      (await lab.rows("staff_actions")).map((a) => [
        a.user_name,
        a.target,
        a.detail,
      ]),
      [["Anna", "n8n Small (1042)", "close"]],
      where,
    );
    assert.deepEqual(
      [lab.deplo.apps.size, lab.deplo.teams.size, lab.held(), await lab.ips()],
      [0, 0, [], []],
      where,
    );
  };
  const seen = await everyDeath(failedOrder, clicks, closed);
  assert.ok(seen.includes("storage.insert"));
  await everyFault(failedOrder, clicks, closed);

  const lab = await failedOrder();
  await Promise.all([clicks(lab), clicks(lab)]);
  await closed(lab, "two clicks at once");
});

test("of a close and a new attempt at once, one is done and the other does not undo it", async () => {
  for (let n = 1; n < 12; n++) {
    const lab = await failedOrder();
    lab.ends = () => "running";
    const again = () => lab.host.call("services.retry", { id: "svc_1" });
    await Promise.all(n % 2 ? [clicks(lab), again()] : [again(), clicks(lab)]);
    await lab.settle();
    const s = await lab.service();
    const types = (await lab.told()).map((t) => t.type).slice(1);
    assert.deepEqual(
      types,
      [s.state === "active" ? "service.ready" : "service.deleted"],
      s.state,
    );
    assert.equal(lab.deplo.apps.size, s.state === "active" ? 1 : 0);
  }
});

test("closing a failed order leaves alone what another order of the customer is making", async () => {
  const lab = await failedOrder();
  const intent = new Date().toISOString();
  await lab.run(() =>
    update(
      "customers",
      { id: "cus_1" },
      { team_id: null, team_intent_at: intent },
    ),
  );
  await clicks(lab);
  assert.equal(utc((await lab.customer()).team_intent_at), intent);
});

test("what staff do is logged once, with who did it, whatever happens to the run", async () => {
  const anna = {
    userId: "usr_anna",
    name: "Anna",
    permissions: ["ext.hosting.manage_services"],
  };
  const ask = (lab: Lab, op: LifecycleOp = "suspend") =>
    lab.host.call(
      "services.lifecycle",
      { serviceId: "svc_1", op },
      anna as never,
    );
  const log = async (lab: Lab) =>
    (await lab.rows("staff_actions")).map((a) => [
      a.user_id,
      a.user_name,
      a.action,
      a.target,
      a.detail,
    ]);
  const line = ["usr_anna", "Anna", "services.lifecycle", "n8n Small (1042)"];

  for (const action of ["apps.suspend", "apps.close"]) {
    const op = action === "apps.close" ? "close" : "suspend";
    const lab = await anActive();
    lab.host.loseAnswer(action);
    await ask(lab, op);
    assert.deepEqual(await log(lab), [], "it is not known yet");
    await lab.settle();
    assert.deepEqual(await log(lab), [[...line, op]]);
    await minutes(lab);
    assert.equal((await log(lab)).length, 1);
  }

  await everyDeath(anActive, ask, async (lab, where) => {
    const { state } = await lab.service();
    const wanted = state === "suspended" ? [[...line, "suspend"]] : [];
    assert.deepEqual(await log(lab), wanted, where);
  });

  // The App is another customer's: the service ends without a change in Deplo.
  const lab = await anActive();
  await handOver(lab);
  await ask(lab, "close");
  assert.deepEqual(await log(lab), [[...line, "close"]]);
});
