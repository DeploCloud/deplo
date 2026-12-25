import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import type { AppUsage, TeamUsage } from "@deplocloud/sdk/manifest";
import { call } from "../src/shared/host";
import { all, insert, readKv } from "../src/shared/store";
import type { CallbackRow, ServiceRow } from "../src/shared/types";
import { problems } from "./contract";
import { aCustomer, aService, type HostingHost, hosting } from "./host";

const MB = 1024 ** 2;
const START = Date.parse("2026-12-26T10:00:00.000Z");
beforeEach(() => mock.timers.enable({ apis: ["Date"], now: START }));
afterEach(() => mock.timers.reset());

const used = {
  cpuMillis: null,
  memoryBytes: null,
  trafficInBytes: 0,
  trafficOutBytes: 0,
  sampledAt: null,
};
const app = (mb: number | null): AppUsage => ({
  ...used,
  diskBytes: mb === null ? null : mb * MB,
});
const team = (mb: number): NonNullable<TeamUsage["usage"]> => ({
  ...used,
  diskBytes: mb * MB,
});

/** A team with these services: a single app gets its App, as the engine would have left it. */
async function world(services: Partial<ServiceRow>[], answers = {}) {
  const host = hosting(answers);
  const { deplo } = host;
  const { userId } = deplo.addUser({ email: "mario@example.com" });
  const made = await host.inside(async () => {
    const { teamId } = await call("teams.provision", {
      name: "Mario Rossi apps",
      ownerUserId: userId,
      preset: "one_app",
      deleteWhenEmpty: true,
    });
    await insert("customers", aCustomer({ user_id: userId, team_id: teamId }));
    const apps: string[] = [];
    for (const [i, change] of services.entries()) {
      const { id } = await call("apps.provision_template", {
        teamId,
        templateSlug: "n8n",
        variantSlug: "small",
      });
      apps.push(id);
      await insert(
        "services",
        aService({
          order_id: `${i}`,
          id: `svc_${i}`,
          team_id: teamId,
          app_id: id,
          ...change,
        }),
      );
    }
    return { teamId, apps };
  });
  return { host, deplo, ...made };
}
const warnings = (host: HostingHost) =>
  host.inside(() =>
    all("callbacks", { type: "service.usage_warning" }),
  ) as Promise<CallbackRow[]>;
const said = (r: CallbackRow) => JSON.parse(r.body);
const high = (host: HostingHost, teamId: string) =>
  host.event("team.usage_high", { teamId });

test("80% twice in a month is one warning, a new month another", async () => {
  const { host, deplo, teamId, apps } = await world([{ disk_gb: 10 }]);
  deplo.appUsage.set(apps[0], app(8192));
  await high(host, teamId);
  deplo.appUsage.set(apps[0], app(9999));
  mock.timers.tick(24 * 3600_000);
  await high(host, teamId);
  const [first, ...more] = await warnings(host);
  assert.equal(more.length, 0);
  assert.deepEqual(problems("UsageWarningEvent", said(first)), []);
  assert.deepEqual(said(first).warning, {
    resource: "disk",
    used_mb: 8192,
    sold_mb: 10240,
  });
  assert.equal(said(first).service.order_id, "0");
  mock.timers.tick(10 * 24 * 3600_000);
  await high(host, teamId);
  assert.equal((await warnings(host)).length, 2);
});

test("79% is no warning, and neither is what was not measured or not sold", async () => {
  const { host, deplo, teamId, apps } = await world([
    { disk_gb: 10 },
    { disk_gb: 10 },
    { disk_gb: null },
  ]);
  deplo.appUsage.set(apps[0], app(8191));
  deplo.appUsage.set(apps[2], app(50_000));
  await high(host, teamId);
  assert.equal((await warnings(host)).length, 0);
});

test("of two apps in a team only the full one is warned, on its own numbers", async () => {
  const { host, deplo, teamId, apps } = await world([
    { disk_gb: 10, backup_gb: 1 },
    { disk_gb: 10, backup_gb: 1 },
  ]);
  deplo.appUsage.set(apps[0], app(10_000));
  deplo.appUsage.set(apps[1], app(6_400));
  deplo.usage.set(teamId, team(16_400));
  deplo.backupBytes.set(teamId, 2048 * MB);
  await high(host, teamId);
  const sent = (await warnings(host)).map(said);
  assert.deepEqual(
    sent.map((s) => [s.service.order_id, s.warning.resource]),
    [["0", "disk"]],
    "whose backups they are is not known",
  );
});

test("one app alone answers for the team's backups, and disk and backup are two warnings", async () => {
  const { host, deplo, teamId, apps } = await world([
    { disk_gb: 1, backup_gb: 2 },
  ]);
  deplo.appUsage.set(apps[0], app(1000));
  deplo.backupBytes.set(teamId, 1700 * MB);
  await high(host, teamId);
  const sent = (await warnings(host)).map(said);
  assert.deepEqual(
    sent.map((s) => s.warning).sort((a, b) => a.sold_mb - b.sold_mb),
    [
      { resource: "disk", used_mb: 1000, sold_mb: 1024 },
      { resource: "backup", used_mb: 1700, sold_mb: 2048 },
    ],
  );
});

test("a Managed service is measured by its whole team", async () => {
  const { host, deplo, teamId } = await world([
    { mode: "managed", app_id: null, disk_gb: 10, backup_gb: 10 },
  ]);
  deplo.usage.set(teamId, team(9_000));
  deplo.backupBytes.set(teamId, 9_500 * MB);
  await high(host, teamId);
  assert.equal((await warnings(host)).length, 2);
});

test("a service that is closing or gone is not warned", async () => {
  const states = ["closing", "deleted", "failed", "provisioning"] as const;
  const { host, deplo, teamId, apps } = await world(
    states.map((state) => ({ state })),
  );
  for (const id of apps) deplo.appUsage.set(id, app(10_240));
  await high(host, teamId);
  assert.equal((await warnings(host)).length, 0);
});

test("one service that cannot be read does not silence the next", async () => {
  const w = await world([{ app_id: "app_gone" }, {}]);
  w.deplo.appUsage.set(w.apps[1], app(10_240));
  await high(w.host, w.teamId);
  assert.deepEqual(
    (await warnings(w.host)).map((r) => said(r).service.order_id),
    ["1"],
  );
});

test("an event of an App that is not ours does nothing", async () => {
  const { host } = await world([{}]);
  const everything = async () =>
    JSON.stringify(
      await host.inside(async () => [
        await all("services"),
        await all("callbacks"),
        [...host.storage],
      ]),
    );
  const before = await everything();
  const ids = { teamId: "team_other", appId: "app_other" };
  for (const e of [
    "deployment.succeeded",
    "deployment.failed",
    "database.ready",
    "team.usage_high",
  ] as const) {
    await host.event(e, ids);
    await host.event(e);
  }
  assert.equal(await everything(), before);
});

test("servers that go off and come back", async () => {
  const { host } = await world([]);
  const off = () => host.inside(() => readKv("servers.offline"));
  await host.event("server.online", { serverId: "srv_1" });
  await host.event("server.offline", { serverId: "srv_1" });
  await host.event("server.offline", { serverId: "srv_1" });
  await host.event("server.offline", { serverId: "srv_2" });
  assert.deepEqual(await off(), ["srv_1", "srv_2"]);
  await host.event("server.online", { serverId: "srv_1" });
  assert.deepEqual(await off(), ["srv_2"]);
  await host.event("server.offline");
  assert.deepEqual(await off(), ["srv_2"]);
});

test("an event never throws, whatever Deplo answers", async () => {
  const log = mock.method(console, "error", () => {});
  const { host, teamId } = await world([{}], {
    "usage.read": () => {
      throw new DeploError("UNAVAILABLE", "no");
    },
  });
  await high(host, teamId);
  host.breakStorage("full");
  await high(host, teamId);
  await host.event("server.offline", { serverId: "srv_1" });
  await host.event("deployment.succeeded", { appId: "app_1", teamId });
  log.mock.restore();
});
