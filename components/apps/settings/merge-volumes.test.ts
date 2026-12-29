import { test } from "node:test";
import assert from "node:assert/strict";

import type { VolumeMount } from "@/lib/types/container";
import { mergeVolumes } from "./merge-volumes";

const vol = (id: string, mountPath = `/${id}`) =>
  ({ id, type: "named", name: id, mountPath, readOnly: false }) as VolumeMount;

test("a teammate's volume joins the edit in progress instead of being removed by it", () => {
  const before = [vol("a"), vol("b"), vol("c")];
  const draft = [vol("a", "/mine"), vol("b"), vol("new")];
  const server = [vol("a"), vol("c"), vol("theirs")];
  assert.deepEqual(
    mergeVolumes(draft, before, server).map((v) => [v.id, v.mountPath]),
    [
      ["a", "/mine"],
      ["new", "/new"],
      ["theirs", "/theirs"],
    ],
    "my edit and my delete stay, their delete and their volume land",
  );
});

test("a volume just saved here is not doubled when the server lists it", () => {
  assert.deepEqual(
    mergeVolumes([vol("a"), vol("new")], [vol("a")], [vol("a"), vol("new")]),
    [vol("a"), vol("new")],
  );
});
