import { test } from "node:test";
import assert from "node:assert/strict";

import { poll, type PollEnv } from "./use-poll";

function fakeEnv() {
  let clock = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const listeners = new Set<() => void>();
  let shown = true;
  const env: PollEnv = {
    setTimeout: (fn, ms) => {
      timers.set(++seq, { at: clock + ms, fn });
      return seq;
    },
    clearTimeout: (id) => void timers.delete(id as number),
    visible: () => shown,
    onVisible: (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
  const flush = () => new Promise((r) => setImmediate(r));
  return {
    env,
    pending: () => [...timers.values()].map((t) => t.at - clock),
    async advance(ms: number) {
      clock += ms;
      for (const [id, t] of [...timers]) {
        if (t.at > clock) continue;
        timers.delete(id);
        t.fn();
      }
      await flush();
    },
    async show(on: boolean) {
      shown = on;
      for (const fn of listeners) fn();
      await flush();
    },
    listeners,
    flush,
  };
}

function deferred() {
  let resolve!: (v?: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("runs at once, then waits the interval after each run settles, never two at once", async () => {
  const f = fakeEnv();
  const runs: ReturnType<typeof deferred>[] = [];
  poll(
    () => {
      const d = deferred();
      runs.push(d);
      return d.promise;
    },
    1000,
    () => {},
    { env: f.env },
  );
  assert.equal(runs.length, 1);
  await f.advance(5000);
  assert.equal(runs.length, 1, "no tick while the first is in flight");
  runs[0].resolve();
  await f.flush();
  assert.deepEqual(f.pending(), [1000]);
  await f.advance(1000);
  assert.equal(runs.length, 2);
});

test("pauses while hidden and polls once on return", async () => {
  const f = fakeEnv();
  let runs = 0;
  poll(
    () => void runs++,
    1000,
    () => {},
    { env: f.env },
  );
  await f.flush();
  await f.show(false);
  await f.advance(5000);
  assert.equal(runs, 1);
  assert.deepEqual(f.pending(), []);
  await f.show(true);
  assert.equal(runs, 2);
  assert.deepEqual(f.pending(), [1000]);
});

test("does not start in a hidden tab until it is shown", async () => {
  const f = fakeEnv();
  await f.show(false);
  let runs = 0;
  poll(
    () => void runs++,
    1000,
    () => {},
    { env: f.env },
  );
  assert.equal(runs, 0);
  await f.show(true);
  assert.equal(runs, 1);
});

test("stop aborts the run in flight, cancels the wait and never reports it", async () => {
  const f = fakeEnv();
  let signal: AbortSignal | undefined;
  const settled: unknown[] = [];
  const d = deferred();
  const p = poll(
    (s) => {
      signal = s;
      return d.promise;
    },
    1000,
    (e) => settled.push(e),
    { env: f.env },
  );
  p.stop();
  assert.equal(signal?.aborted, true);
  d.resolve();
  await f.flush();
  assert.deepEqual(settled, []);
  assert.deepEqual(f.pending(), []);
  assert.equal(f.listeners.size, 0);
});

test("a new run aborts the one in flight, and only the new one settles", async () => {
  const f = fakeEnv();
  const signals: AbortSignal[] = [];
  const runs: ReturnType<typeof deferred>[] = [];
  let settles = 0;
  const p = poll(
    (s) => {
      signals.push(s);
      const d = deferred();
      runs.push(d);
      return d.promise;
    },
    1000,
    () => settles++,
    { env: f.env },
  );
  p.now();
  assert.equal(signals[0].aborted, true);
  runs[0].reject(new DOMException("aborted", "AbortError"));
  runs[1].resolve();
  await f.flush();
  assert.equal(settles, 1);
  assert.deepEqual(f.pending(), [1000]);
});

test("a failure is reported and polling goes on; a success clears it", async () => {
  const f = fakeEnv();
  const settled: unknown[] = [];
  let fail = true;
  poll(
    () => {
      if (fail) throw new Error("down");
    },
    1000,
    (e) => settled.push(e),
    { env: f.env },
  );
  await f.flush();
  assert.equal((settled[0] as Error).message, "down");
  fail = false;
  await f.advance(1000);
  assert.equal(settled[1], null);
});

test("returning false stops it until a manual run", async () => {
  const f = fakeEnv();
  let runs = 0;
  const p = poll(
    () => ++runs < 2,
    1000,
    () => {},
    { env: f.env },
  );
  await f.flush();
  await f.advance(1000);
  assert.equal(runs, 2);
  assert.deepEqual(f.pending(), []);
  await f.show(true);
  assert.equal(runs, 2, "coming back does not wake a stopped poll");
  p.now();
  await f.flush();
  assert.equal(runs, 3);
});

test("a new interval reschedules the wait; without immediate the first run waits", async () => {
  const f = fakeEnv();
  let runs = 0;
  const p = poll(
    () => void runs++,
    30_000,
    () => {},
    {
      env: f.env,
      immediate: false,
    },
  );
  assert.equal(runs, 0);
  assert.deepEqual(f.pending(), [30_000]);
  p.setEvery(2000);
  assert.deepEqual(f.pending(), [2000]);
  await f.advance(2000);
  assert.equal(runs, 1);
});
