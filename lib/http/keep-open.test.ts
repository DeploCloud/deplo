import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { keepOpenWhile } from "./keep-open";

const later = <T>(ms: number, v: () => T) =>
  new Promise<T>((r) => setTimeout(() => r(v()), ms));

describe("keepOpenWhile", () => {
  test("a quick answer goes out as it is", async () => {
    const res = Response.json({ a: 1 }, { status: 415 });
    assert.equal(await keepOpenWhile(Promise.resolve(res), 50, 10), res);
  });

  test("a slow one starts early, keeps sending, and is still JSON", async () => {
    const at = Date.now();
    const res = await keepOpenWhile(
      later(400, () => Response.json({ data: { ok: true } })),
      20,
      20,
    );
    assert.ok(Date.now() - at < 300, "started before the answer was ready");
    assert.match(res.headers.get("cache-control")!, /no-transform/);
    const text = await res.text();
    assert.ok(text.indexOf("{") >= 3, "spaces came before the answer");
    assert.deepEqual(JSON.parse(text), { data: { ok: true } });
  });

  test("a caller who leaves does not stop the work", async () => {
    let done = false;
    const res = await keepOpenWhile(
      later(60, () => {
        done = true;
        return Response.json({});
      }),
      10,
      10,
    );
    await res.body!.cancel();
    await later(90, () => null);
    assert.equal(done, true);
  });
});
