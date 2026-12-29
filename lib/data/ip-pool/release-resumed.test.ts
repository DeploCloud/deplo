import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { ipAssignments } from "../../db/schema/control-plane/network";
import { rerouteApp } from "../../deploy/build/reroute";
import { TEAM_A } from "../identity-test-helpers";
import { rerouteDatabase } from "../databases/stack";
import { finishOpenReleases } from "./orphans";
import {
  addressBook,
  calls,
  db,
  deployed,
  during,
  give,
  giveToB,
  GONE,
  markOf,
  offEveryAddress,
  release,
  releaseFixture,
} from "./release-ports-test-helpers";

releaseFixture();

const NETWORK_A = `deplo-team-${TEAM_A}`;
const rowOf = async (id: string) =>
  (await db.select().from(ipAssignments).where(eq(ipAssignments.id, id)))[0]!;
const leaving = async () =>
  (await addressBook.addressUsers({ address: GONE })).networks;

/** What a release leaves when Deplo stops right after closing the assignment. */
const cutShort = (id: string) =>
  db
    .update(ipAssignments)
    .set({
      releasedAt: new Date().toISOString(),
      releasedBy: "staff",
      releaseOpen: true,
    })
    .where(eq(ipAssignments.id, id));

test("a release a restart cut short is finished by the sweep, once", async () => {
  const gone = await give(GONE);
  await rerouteApp("prj_web");
  await rerouteDatabase("db_main");
  await cutShort(gone);
  assert.deepEqual(await leaving(), [NETWORK_A]);

  await finishOpenReleases();
  assert.deepEqual(await leaving(), []);
  assert.ok(!addressBook.bound.has(GONE));
  assert.ok(!deployed["web"]!.includes(GONE));
  assert.ok(!deployed["db-main"]!.includes(GONE));
  assert.equal(await markOf(gone), null);
  const row = await rowOf(gone);
  assert.equal(row.releaseOpen, false);
  assert.equal(row.releasedBy, "staff");

  calls.length = 0;
  await finishOpenReleases();
  assert.deepEqual(calls, []);
  await giveToB();
});

test("one that cannot go on yet is tried again by the next sweep", async () => {
  const gone = await give(GONE);
  await cutShort(gone);
  during.unbind = async () => {
    throw new Error("server unreachable");
  };
  await finishOpenReleases();
  assert.equal((await rowOf(gone)).releaseOpen, true);
  delete during.unbind;
  await finishOpenReleases();
  assert.equal((await rowOf(gone)).releaseOpen, false);
  assert.ok(!addressBook.bound.has(GONE));
});

test("finishing a release takes nothing from the team the address went to since", async () => {
  const gone = await give(GONE);
  await cutShort(gone);
  offEveryAddress("web");
  await giveToB();

  await finishOpenReleases();
  assert.ok(addressBook.bound.has(GONE), "it is the new team's");
  assert.deepEqual(await leaving(), [], "the old team is off it");
  assert.equal((await rowOf(gone)).releaseOpen, false);
});

test("a release that goes through, or is undone, leaves nothing to finish", async () => {
  const gone = await give(GONE);
  during.unbind = async () => {
    throw new Error("server unreachable");
  };
  await assert.rejects(release(gone));
  assert.equal((await rowOf(gone)).releaseOpen, false);
  assert.equal((await rowOf(gone)).releasedAt, null);
  delete during.unbind;
  await release(gone);
  assert.equal((await rowOf(gone)).releaseOpen, false);
});

test("a team that keeps the address after a failed release keeps leaving from it", async () => {
  const gone = await give(GONE);
  assert.deepEqual(await leaving(), [NETWORK_A]);
  during.unbind = async () => {
    throw new Error("still in use");
  };
  await assert.rejects(release(gone), /still in use/);
  assert.equal((await rowOf(gone)).releasedAt, null);
  assert.deepEqual(await leaving(), [NETWORK_A]);
});
