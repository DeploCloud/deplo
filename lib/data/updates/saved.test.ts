import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { runWithIdentity } from "../../auth/request-context";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { captureFetch } from "../../notify/fetch-capture-test-helpers";
import { DEPLO_VERSION } from "../../version";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
} from "../identity-test-helpers";
import { listDeploReleases } from "./index";
import { savedUpdates } from "./saved";

const ADMIN = "admin1";
const MEMBER = "member2";

describe("the Updates page from saved copies", () => {
  let db: TestDb;
  let pg: PGlite;

  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
  });
  after(async () => {
    __resetTestDb();
    await pg.close();
  });
  beforeEach(async () => {
    await pg.exec(TRUNCATE_IDENTITY);
    await pg.exec("TRUNCATE github_cache, github_limits");
    await seedIdentity(db, {
      users: [
        { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
        { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
      ],
    });
  });

  const as = <T>(userId: string, fn: () => Promise<T>) =>
    runWithIdentity({ userId, teamId: TEAM_A }, fn);
  const releases = ["9.4.0", "9.3.0", "9.2.0", "9.1.0"].map((v) => ({
    tag_name: `v${v}`,
    body: `notes of ${v}`,
    package: { version: v },
  }));
  const answer = (url: string) =>
    url.startsWith("https://deplo.build/")
      ? Response.json({
          latest: "v9.4.0",
          releases: [...releases, { tag_name: `v${DEPLO_VERSION}` }],
        })
      : new Response("no", { status: 500 });

  test("nothing saved yet: null, without asking anyone or marking the list unread", async () => {
    const capture = captureFetch(answer);
    try {
      assert.equal(await as(ADMIN, savedUpdates), null);
      assert.equal(capture.calls.length, 0);
      const rows = await pg.query("SELECT url FROM github_cache");
      assert.equal(rows.rows.length, 0);
    } finally {
      capture.restore();
    }
  });

  test("an old copy fills the page without a request, with only the notes it shows", async () => {
    const capture = captureFetch(answer);
    try {
      await as(ADMIN, () => listDeploReleases());
      const asked = capture.calls.length;
      await pg.exec(
        "UPDATE github_cache SET fetched_at = now() - interval '3 days'",
      );
      const saved = await as(ADMIN, savedUpdates);
      assert.equal(capture.calls.length, asked);
      assert.equal(saved?.updateInfo.next, "v9.4.0");
      assert.equal(saved?.updateInfo.automatic.enabled, true);
      assert.deepEqual(
        saved?.deploChangelog.releases.map((r) => r.body),
        ["notes of 9.4.0", "notes of 9.3.0", "notes of 9.2.0", "", ""],
      );
    } finally {
      capture.restore();
    }
  });

  test("only an instance admin reads it", async () => {
    await assert.rejects(as(MEMBER, savedUpdates));
  });
});
