import { test } from "node:test";
import assert from "node:assert/strict";

import type { StoreRelease } from "../../templates/releases";
import { nextAutomaticHop, nextHop } from "./hops";
import { sameStack, serviceRenames } from "./service-names";
import { applyServiceRenames } from "../../migration/map/compose-rename";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-06-10T00:00:00.000Z");
const step = { service: "web", command: "true", timeoutSeconds: 60 };

const rel = (
  release: number,
  {
    days = 10,
    steps = false,
    ...over
  }: { days?: number; steps?: boolean } & Partial<
    Omit<StoreRelease, "steps">
  > = {},
): StoreRelease => ({
  template: "notes",
  variant: "default",
  release,
  version: `${release}.0.0`,
  minDeplo: "0.9.0",
  publishedAt: new Date(NOW - days * DAY).toISOString(),
  auto: true,
  security: false,
  message: null,
  compose: "",
  config: "",
  ...over,
  steps: { before: steps ? [step] : [], after: [] },
});
const manual = (...above: StoreRelease[]) => nextHop(above)?.release ?? null;
const auto = (above: StoreRelease[], held: number | null = null) =>
  nextAutomaticHop(above, held, NOW)?.release ?? null;

test("an update goes to the newest, but never past one with steps or a message", () => {
  assert.equal(manual(), null);
  assert.equal(manual(rel(2), rel(3), rel(4)), 4);
  assert.equal(manual(rel(2), rel(3, { steps: true }), rel(4)), 3);
  assert.equal(manual(rel(2), rel(3, { auto: false }), rel(4)), 3);
});

test("by itself Deplo waits three days, unless it fixes a flaw", () => {
  assert.equal(auto([rel(2), rel(3, { days: 1 })]), 2);
  assert.equal(auto([rel(2, { days: 1 })]), null);
  assert.equal(auto([rel(2, { days: 1, security: true })]), 2);
  assert.equal(auto([rel(2, { days: 3 })]), 2);
});

test("by itself Deplo never installs one that asks a person, or one it held back", () => {
  assert.equal(auto([rel(2, { auto: false }), rel(3)]), null);
  assert.equal(auto([rel(2), rel(3, { auto: false }), rel(4)]), 2);
  assert.equal(auto([rel(2)], 2), null, "it failed or was undone");
  assert.equal(auto([rel(2), rel(3)], 2), 3, "a newer one is tried");
  assert.equal(
    auto([rel(2, { steps: true }), rel(3)], 2),
    null,
    "the steps of a held one are never skipped",
  );
});

const RELEASE = `services:
  web:
    image: acme/notes:1
    hostname: notes
    depends_on: [db]
    environment:
      DB_HOST: db
  db:
    image: postgres:16
`;

test("the names an App gave its services are carried onto another release", () => {
  const renames = new Map([
    ["db", "db-2"],
    ["notes", "notes-2"],
  ]);
  const mine = applyServiceRenames(RELEASE, renames);
  assert.match(mine, /DB_HOST: db-2/);
  assert.deepEqual(serviceRenames(RELEASE, mine), renames);
  assert.equal(sameStack(RELEASE, mine), true);
  assert.equal(sameStack(RELEASE, RELEASE), true);
  assert.equal(
    sameStack(RELEASE, mine.replace("postgres:16", "postgres:17")),
    false,
  );
  assert.equal(sameStack(RELEASE, RELEASE.replace(/  db:[^]*$/, "")), false);

  const next = applyServiceRenames(
    RELEASE.replace("  web:", "  cache:\n    image: redis:8\n  web:"),
    renames,
  );
  assert.match(next, /^  cache:$/m, "a new service keeps its name");
  assert.match(next, /^  db-2:$/m);
});
