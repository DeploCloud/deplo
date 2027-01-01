import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { addServer } from "./enrollment";
import { UserError } from "../../i18n/user-error";
import { runWithLocale } from "../../i18n/request-locale";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db);
  process.env.DEPLO_PUBLIC_URL = "http://deplo.acme.com";
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("addServer on an http Deplo needs the admin to accept the clear install", async () => {
  await assert.rejects(
    asOwner(() => addServer({ name: "eu-1" })),
    (e: Error) =>
      e.message ===
      "This Deplo is on an http address, so the install command travels unencrypted. Confirm you accept that, or give Deplo a domain with HTTPS first.",
  );
  const added = await asOwner(() =>
    addServer({ name: "eu-1", acceptUnencrypted: true }),
  );
  assert.match(
    added.installCommand,
    /^curl -fsSL 'http:\/\/deplo\.acme\.com\//,
  );
});

test("a refused server reads in the panel's language and keeps English as its message", async () => {
  await runWithLocale("it", () =>
    assert.rejects(
      asOwner(() => addServer({ name: "eu-2" })),
      (e: unknown) => {
        assert.ok(e instanceof UserError);
        assert.match(e.message, /^This Deplo is on an http address/);
        assert.equal(
          e.localized,
          "Questo Deplo è su un indirizzo http, quindi il comando di installazione viaggia non cifrato. Conferma che ti va bene, o prima dai a Deplo un dominio con HTTPS.",
        );
        return true;
      },
    ),
  );
});
