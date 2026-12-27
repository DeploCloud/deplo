import { test } from "node:test";
import assert from "node:assert/strict";

import { nextReattach, nextReopen } from "./reattach";

test("a crash loop runs out of tries, a stream that held starts over", () => {
  let tries = 0;
  for (;;) {
    const next = nextReattach(tries, 500);
    if (!next) break;
    tries = next.tries;
  }
  assert.equal(tries, 60);
  assert.deepEqual(nextReattach(tries, 3_600_000), { tries: 1, waitMs: 1_000 });
  assert.deepEqual(nextReattach(4, 500), { tries: 5, waitMs: 10_000 });
});

test("a cut stream is opened again for as long as a panel restart takes", () => {
  let tries = 0;
  let waited = 0;
  for (;;) {
    const next = nextReopen(tries, 0);
    if (!next) break;
    tries = next.tries;
    waited += next.waitMs;
  }
  assert.equal(waited, 35_000);
  assert.deepEqual(nextReopen(tries, 3_600_000), { tries: 1, waitMs: 1_000 });
});
