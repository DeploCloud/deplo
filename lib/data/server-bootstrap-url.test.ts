import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import { TRUNCATE_INFRA, seedServerRow } from "./infra-test-helpers";
import { reissueBootstrap } from "./servers/enrollment";

process.env.DEPLO_SECRET = "test-secret-for-bootstrap-url-aaaaaaaa";

let db: TestDb;
let pg: PGlite;

const HOST_IP = "203.0.113.7";
const OTHER = "198.51.100.9";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
  delete process.env.DEPLO_SERVER_IP;
  delete process.env.DEPLO_PUBLIC_URL;
  delete process.env.DEPLO_PANEL_PORT;
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_INFRA}
    truncate table activities, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServerRow(db, {
    id: "srv_host",
    name: "this box",
    ip: HOST_IP,
    deploHost: true,
    host: HOST_IP,
  });
  await seedServerRow(db, {
    id: "srv_far",
    name: "elsewhere",
    ip: OTHER,
    host: OTHER,
  });
  process.env.DEPLO_SERVER_IP = HOST_IP;
  process.env.DEPLO_PUBLIC_URL = "https://deplo-cb00710b.invalid:8443";
  process.env.DEPLO_PANEL_PORT = "3001";
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("this host's own agent is bootstrapped over loopback, on the port the installer chose", async () => {
  const res = await asOwner(() => reissueBootstrap("srv_host"));
  assert.match(
    res.installCommand,
    /'http:\/\/127\.0\.0\.1:3001\/install-agent\.sh'/,
  );
  assert.match(
    res.installCommand,
    /bash \/tmp\/deplo-agent-install\.sh - 'http:\/\/127\.0\.0\.1:3001'$/,
  );
  assert.equal(
    res.installCommand.includes("fsSLk"),
    false,
    "nothing to distrust over loopback",
  );
});

test("with no port declared it is the port a plain install publishes", async () => {
  delete process.env.DEPLO_PANEL_PORT;
  const res = await asOwner(() => reissueBootstrap("srv_host"));
  assert.match(
    res.installCommand,
    /'http:\/\/127\.0\.0\.1:3000\/install-agent\.sh'/,
  );
});

test("another machine still calls home to the address it can reach", async () => {
  const res = await asOwner(() => reissueBootstrap("srv_far"));
  assert.match(
    res.installCommand,
    /'https:\/\/deplo-cb00710b\.invalid:8443\/install-agent\.sh'/,
  );
});

test("an http Deplo mints a new command for another machine only once the admin accepts it travels unencrypted", async () => {
  process.env.DEPLO_PUBLIC_URL = "http://deplo-cb00710b.invalid:3000";
  await assert.rejects(
    asOwner(() => reissueBootstrap("srv_far")),
    /unencrypted/i,
  );
  const res = await asOwner(() =>
    reissueBootstrap("srv_far", { acceptUnencrypted: true }),
  );
  assert.match(
    res.installCommand,
    /'http:\/\/deplo-cb00710b\.invalid:3000\/install-agent\.sh'/,
  );
});

test("this host's own command needs no such consent: it never leaves the machine", async () => {
  process.env.DEPLO_PUBLIC_URL = "http://deplo-cb00710b.invalid:3000";
  const res = await asOwner(() => reissueBootstrap("srv_host"));
  assert.match(res.installCommand, /'http:\/\/127\.0\.0\.1:3001'$/);
});
