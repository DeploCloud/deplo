import { test } from "node:test";
import assert from "node:assert/strict";
import {
  claimEnvSelection,
  registerEnvSelection,
  copyEnvItems,
  readableEnvItems,
  retainEnvSelection,
  runEnvBulk,
  type BulkEnvItem,
} from "./env-bulk";
import { parseEnvFile } from "../env-file";

test("copy includes only readable Plain values and keeps scopes and special characters", () => {
  const items: BulkEnvItem[] = [
    { id: "a", key: "PORT", type: "plain", value: "3000", scope: "API" },
    { id: "b", key: "TOKEN", type: "secret", value: "never-copy" },
    { id: "c", key: "MASKED", type: "plain", masked: true, value: "hidden" },
    { id: "d", key: "PREVIEW", type: "plain" },
    { id: "e", key: "EMPTY", type: "plain", value: "" },
    { id: "f", key: "TEXT", type: "plain", value: 'line 1\n"line 2"\\' },
  ];
  assert.deepEqual(
    readableEnvItems(items).map((item) => item.id),
    ["a", "e", "f"],
  );
  assert.equal(
    copyEnvItems(items),
    `# --- API ---\n\nPORT="3000"\nEMPTY=""\nTEXT='${items[5].value}'`,
  );
});

test("a copy pasted back gives the same values, whatever is in them", () => {
  const values = [
    '{"a":"b","n":1}',
    "C:\\new\\table",
    "-----BEGIN KEY-----\nabc+/=\n-----END KEY-----\n",
    `it's "both"`,
    "a # b",
    "p$ss",
    " padded ",
  ];
  const items = values.map((value, i) => ({
    id: `${i}`,
    key: `K${i}`,
    type: "plain",
    value,
  }));
  assert.deepEqual(
    parseEnvFile(copyEnvItems(items)).map((e) => e.value),
    values,
  );
});

test("a copy pasted back keeps each note, line by line, and no scope becomes one", () => {
  const items: BulkEnvItem[] = [
    {
      id: "a",
      key: "API_URL",
      type: "plain",
      value: "x",
      scope: "web",
      note: "Public base",
    },
    { id: "b", key: "DEBUG", type: "plain", value: "false", scope: "web" },
    {
      id: "c",
      key: "PORT",
      type: "plain",
      value: "3000",
      scope: "api",
      note: "two\nlines",
    },
  ];
  const copied = copyEnvItems(items);
  assert.equal(
    copied,
    '# --- web ---\n\n# Public base\nAPI_URL="x"\nDEBUG="false"\n\n# --- api ---\n\n# two\n# lines\nPORT="3000"',
  );
  assert.deepEqual(parseEnvFile(copied), [
    { key: "API_URL", value: "x", note: "Public base" },
    { key: "DEBUG", value: "false" },
    { key: "PORT", value: "3000", note: "two\nlines" },
  ]);
});

test("filtering and collapsing discard hidden selections without restoring them later", () => {
  const selected = new Set(["a", "b", "deleted"]);
  const filtered = retainEnvSelection(selected, ["a", "c"]);
  assert.deepEqual([...filtered], ["a"]);
  assert.deepEqual([...retainEnvSelection(filtered, ["a", "b", "c"])], ["a"]);
  assert.deepEqual([...selected], ["a", "b", "deleted"]);
});

test("bulk keeps successes, reports individual errors and continues after a thrown request", async () => {
  const calls: string[] = [];
  const rows: BulkEnvItem[] = [
    {
      id: "a",
      key: "A",
      remove: async () => {
        calls.push("a");
        return { ok: true };
      },
    },
    {
      id: "b",
      key: "B",
      remove: async () => {
        calls.push("b");
        return { ok: false, error: "Permission denied" };
      },
    },
    {
      id: "c",
      key: "C",
      remove: async () => {
        calls.push("c");
        throw new Error("Disconnected");
      },
    },
    { id: "readonly", key: "READ_ONLY" },
    {
      id: "d",
      key: "D",
      remove: async () => {
        calls.push("d");
        return { ok: true };
      },
    },
  ];
  assert.deepEqual(await runEnvBulk(rows, "remove"), {
    succeeded: ["a", "d"],
    failed: ["b", "c"],
    errors: ["B: Permission denied", "C: Disconnected"],
  });
  assert.deepEqual(calls, ["a", "b", "c", "d"]);
});

test("a shared variable selected in several apps is converted once", async () => {
  let calls = 0;
  const makeSecret = async () => {
    calls++;
    return { ok: true as const };
  };
  const result = await runEnvBulk(
    [
      { id: "app-a:shared", key: "TOKEN", secretId: "shared", makeSecret },
      { id: "app-b:shared", key: "TOKEN", secretId: "shared", makeSecret },
    ],
    "makeSecret",
  );
  assert.equal(calls, 1);
  assert.deepEqual(result.succeeded, ["app-a:shared", "app-b:shared"]);
  assert.deepEqual(result.failed, []);
});

test("failed shared conversions keep every selected reference for retry", async () => {
  let calls = 0;
  const makeSecret = async () => {
    calls++;
    return { ok: false as const, error: "Not found" };
  };
  const result = await runEnvBulk(
    [
      { id: "app-a:shared", key: "TOKEN", secretId: "shared", makeSecret },
      { id: "app-b:shared", key: "TOKEN", secretId: "shared", makeSecret },
    ],
    "makeSecret",
  );
  assert.equal(calls, 1);
  assert.deepEqual(result.failed, ["app-a:shared", "app-b:shared"]);
  assert.deepEqual(result.succeeded, []);
});

test("selecting one ENV section clears the other section and releases unmounted owners", () => {
  const cleared: string[] = [];
  const releaseApp = registerEnvSelection("app", () => cleared.push("app"));
  const releasePreview = registerEnvSelection("preview", () =>
    cleared.push("preview"),
  );
  try {
    claimEnvSelection("app");
    assert.deepEqual(cleared, ["preview"]);
    claimEnvSelection("preview");
    assert.deepEqual(cleared, ["preview", "app"]);
    releasePreview();
    claimEnvSelection("app");
    assert.deepEqual(cleared, ["preview", "app"]);
  } finally {
    releaseApp();
    releasePreview();
  }
});
