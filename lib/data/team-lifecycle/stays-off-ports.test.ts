import { test } from "node:test";
import assert from "node:assert/strict";

import { TEAM_A } from "../identity-test-helpers";
import { rerouteDatabase } from "../databases/stack";
import {
  calls,
  give,
  giveToB,
  GONE,
  LEFT,
  markOf,
  release,
  releaseFixture,
  staff,
  stopRefused,
} from "../ip-pool/release-ports-test-helpers";
import { suspendTeam } from "./suspension";
import { retryPendingStops } from "./sweep";

releaseFixture();

const about = (slug: string) => calls.filter((c) => c.endsWith(` ${slug}`));
const onlyMain = { apps: [], databases: ["db_main"] };

test("a suspended database is not brought up by a release, and frees the address once it stops", async () => {
  const gone = await give(GONE);
  await give(LEFT);
  await rerouteDatabase("db_main");
  stopRefused.add("db-main");
  await staff(() => suspendTeam(TEAM_A));
  calls.length = 0;
  await release(gone);
  assert.deepEqual(about("db-main"), []);
  assert.deepEqual(await markOf(gone), onlyMain);
  stopRefused.clear();
  assert.equal(await retryPendingStops(), 1);
  assert.equal(await markOf(gone), null);
  await giveToB();
});
