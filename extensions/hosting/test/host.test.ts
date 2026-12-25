import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { attempt, call } from "../src/shared/host";
import { type HostingHost, hosting } from "./host";

const customer = async (host: HostingHost) => {
  const { userId } = await call("users.provision", {
    email: "mario@example.com",
    name: "Mario Rossi",
    locale: "it",
  });
  const { teamId } = await call("teams.provision", {
    name: "Mario Rossi apps",
    ownerUserId: userId,
    preset: "one_app",
    deleteWhenEmpty: true,
  });
  await call("teams.quota", { teamId, quota: { memoryMb: 2048, diskGb: 10 } });
  const app = await call("apps.provision_template", {
    teamId,
    templateSlug: "n8n",
    variantSlug: "small",
    serverId: "srv_1",
  });
  assert.equal(host.deplo.apps.get(app.id)?.status, "stopped");
  return { userId, teamId, appId: app.id };
};

test("a lost answer did its work once, and the next one arrives", async () => {
  const host = hosting();
  host.loseAnswer("users.provision");
  await host.inside(async () => {
    const user = { email: "a@example.com", name: "A", locale: "en" as const };
    assert.equal((await attempt("users.provision", user)).code, "UNAVAILABLE");
    assert.equal(host.deplo.users.size, 1);
    assert.equal((await attempt("users.provision", user)).code, "CONFLICT");
  });
});

test("a run that dies did what it had started, and nothing after it", async () => {
  const host = hosting();
  const reached: string[] = [];
  const add = async (email: string) => {
    await call("users.provision", { email, name: email, locale: "en" });
    reached.push(email);
  };
  // The first call of a run reads the panel's address.
  host.dieAfter(3);
  await assert.rejects(
    host.inside(async () => {
      for (const n of [1, 2, 3]) await add(`${n}@example.com`);
    }),
    { code: "TIMEOUT" },
  );
  assert.deepEqual(reached, ["1@example.com"]);
  assert.equal(host.deplo.users.size, 2);
  await host.inside(() => add("4@example.com"));
  assert.equal(host.deplo.users.size, 3, "the next run is whole");
});

test("Deplo in memory: a sold quota takes room, and the last App takes team and user along", async () => {
  const host = hosting();
  const { deplo } = host;
  await host.inside(async () => {
    const memory = async () =>
      (await call("servers.capacity", {})).map((s) => s.room?.memoryMb);
    assert.deepEqual(await memory(), [16384, 16384]);
    const { appId, userId, teamId } = await customer(host);
    assert.deepEqual(await memory(), [14336, 16384]);

    const { closesAt } = await call("apps.close", { appId });
    assert.equal(
      (await attempt("apps.reactivate", { appId })).code,
      "BAD_INPUT",
    );
    deplo.sweep();
    assert.ok(deplo.apps.has(appId), "it waits for its days");
    mock.timers.enable({ apis: ["Date"], now: Date.parse(closesAt) });
    try {
      deplo.sweep();
    } finally {
      mock.timers.reset();
    }
    assert.equal(await call("users.read", { userId }), null);
    assert.equal(
      (await attempt("instance.teams.read", { teamId })).code,
      "NOT_FOUND",
    );
    assert.deepEqual(await memory(), [16384, 16384]);
  });
});

test("Deplo in memory: an address has one holder, and an App with ports needs one", async () => {
  const host = hosting();
  await host.inside(async () => {
    const { teamId } = await customer(host);
    const game = {
      teamId,
      templateSlug: "minecraft",
      variantSlug: "java",
      serverId: "srv_1",
    };
    assert.equal(
      (await attempt("apps.provision_template", game)).code,
      "FORBIDDEN",
    );
    const address = { serverId: "srv_1", address: "203.0.113.11", teamId };
    const { assignmentId } = await call("ip.assign", address);
    assert.equal((await attempt("ip.assign", address)).code, "BAD_INPUT");
    assert.ok((await attempt("apps.provision_template", game)).value);
    await call("ip.release", { assignmentId });
    assert.equal(host.deplo.holder("srv_1", "203.0.113.11"), undefined);
    host.deplo.servers[0].online = false;
    assert.equal((await attempt("ip.assign", address)).code, "UNAVAILABLE");
  });
});
