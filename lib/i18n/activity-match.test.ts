import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { messagesFor } from "./catalog";
import { activityVariants, keyActivity } from "./activity-match";
import { translateActivity, type ActivityKey } from "./activity-text";

function catalog(): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string) => {
    if (typeof node === "string") out.set(path, node);
    else if (node && typeof node === "object")
      for (const [k, v] of Object.entries(node))
        walk(v, path ? `${path}.${k}` : k);
  };
  walk(messagesFor("en").activity, "");
  return out;
}

const variants = activityVariants(catalog());

const backfill = (message: string) => keyActivity(variants, message);
// Two sentences that read the same in English: an old one is left as written.
const SAME_ENGLISH = [
  "apps.moved",
  "folders.appMoved",
  "deploy.loopStopped",
  "deploy.loopStoppedDatabase",
  "apps.restartLoopOn",
  "databases.restartLoopOn",
  "apps.restartLoopOff",
  "databases.restartLoopOff",
  "apps.dataLossAccepted",
  "databases.dataLossAccepted",
];

describe("activity-match", () => {
  test("every way an English entry reads is keyed back to its sentence", () => {
    const misses: string[] = [];
    for (const v of variants) {
      const params: Record<string, string | number> = { ...v.fixed };
      v.groups.forEach((g, i) => {
        params[g.name] = g.number ? 7 : `name-${i}`;
      });
      const english = translateActivity("en", v.key as ActivityKey, params);
      const hit = backfill(english);
      if (hit ? hit.key !== v.key : !SAME_ENGLISH.includes(v.key))
        misses.push(`${v.key}: ${english}`);
    }
    assert.deepEqual(misses, []);
  });

  test("a plural count, a select branch and an optional suffix come back as params", () => {
    assert.deepEqual(backfill("Deleted 1,204 apps"), {
      key: "apps.deletedMany",
      params: { count: 1204 },
    });
    assert.deepEqual(backfill("Moved web to eu-1: the disk was full")?.params, {
      app: "web",
      server: "eu-1",
      why: "the disk was full",
    });
    assert.equal(backfill("Moved web to eu-1"), null);
  });

  test("a sentence no template writes stays unkeyed", () => {
    assert.equal(backfill("Something nobody ever wrote"), null);
  });
});
