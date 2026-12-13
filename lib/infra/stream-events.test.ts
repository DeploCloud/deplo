import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import {
  DEFAULT_PAUSE_ABOVE,
  pumpClientStream,
  streamEvents,
} from "./stream-events";
import type { ClientReadableStream } from "@grpc/grpc-js";

class FakeStream<E> extends EventEmitter {
  paused = false;
  pauses = 0;
  resumes = 0;
  cancelled = false;

  pause(): this {
    this.paused = true;
    this.pauses++;
    return this;
  }
  resume(): this {
    this.paused = false;
    this.resumes++;
    return this;
  }
  cancel(): void {
    this.cancelled = true;
  }
  push(ev: E): boolean {
    if (this.paused) return false;
    this.emit("data", ev);
    return true;
  }
  asStream(): ClientReadableStream<E> {
    return this as unknown as ClientReadableStream<E>;
  }
}

const settle = () => new Promise((r) => setImmediate(r));

async function prime<E>(
  gen: AsyncGenerator<E, void, unknown>,
): Promise<{ first: Promise<IteratorResult<E, void>> }> {
  const first = gen.next();
  await settle();
  return { first };
}

test("pauseAbove pauses the producer at the bound and resumes on drain", async () => {
  const s = new FakeStream<number>();
  const gen = streamEvents<number>(s.asStream(), { pauseAbove: 4 });
  const { first } = await prime(gen);

  s.push(0);
  assert.equal((await first).value, 0);
  for (let i = 1; i <= 3; i++)
    assert.equal(s.push(i), true, `frame ${i} accepted`);
  assert.equal(s.paused, false, "under the bound the producer runs free");
  assert.equal(s.push(4), true);
  assert.equal(s.paused, true, "at the bound the producer is paused");
  assert.equal(s.pauses, 1);

  assert.equal(s.push(99), false, "a paused stream delivers nothing");

  assert.equal((await gen.next()).value, 1);
  await settle();
  assert.equal(s.paused, true, "one slot free is not enough to resume");
  assert.equal((await gen.next()).value, 2);
  await settle();
  assert.equal(s.paused, false, "at half the bound the producer resumes");
  assert.equal(s.resumes, 1);

  assert.equal((await gen.next()).value, 3);
  assert.equal((await gen.next()).value, 4);
  s.emit("end");
  assert.equal((await gen.next()).done, true);
});

test("pauseAbove never drops a frame - it refuses the producer instead", async () => {
  const s = new FakeStream<number>();
  const gen = streamEvents<number>(s.asStream(), { pauseAbove: 2 });
  const { first } = await prime(gen);

  assert.equal(s.push(0), true);
  assert.equal(s.push(1), true);
  assert.equal(s.paused, true);
  assert.equal(s.push(2), false, "the third frame is refused, not dropped");

  const got = [(await first).value];
  await settle();
  assert.equal(s.paused, false);
  assert.equal(s.push(2), true);
  s.emit("end");
  for await (const v of gen) got.push(v);
  assert.deepEqual(got, [0, 1, 2], "every frame arrives, in order, none lost");
});

test("maxQueued still drops the OLDEST - telemetry's contract is unchanged", async () => {
  const s = new FakeStream<number>();
  const gen = streamEvents<number>(s.asStream(), { maxQueued: 2 });
  const { first } = await prime(gen);
  for (let i = 0; i < 5; i++) s.push(i);
  assert.equal(
    s.paused,
    false,
    "the drop-oldest mode must not pause the producer",
  );
  s.emit("end");

  const got = [(await first).value];
  for await (const v of gen) got.push(v);
  assert.deepEqual(got, [3, 4]);
});

test("the default is unbounded and never pauses - a log line is never dropped", async () => {
  const s = new FakeStream<number>();
  const gen = streamEvents<number>(s.asStream());
  const { first } = await prime(gen);
  for (let i = 0; i < 50; i++) s.push(i);
  assert.equal(s.paused, false);
  s.emit("end");

  const got = [(await first).value];
  for await (const v of gen) got.push(v);
  assert.equal(got.length, 50);
});

test("a transport error surfaces after the frames already queued", async () => {
  const s = new FakeStream<number>();
  const gen = streamEvents<number>(s.asStream(), { pauseAbove: 8 });
  const { first } = await prime(gen);
  s.push(1);
  assert.equal((await first).value, 1);
  s.push(2);
  s.emit("error", new Error("boom"));

  assert.equal((await gen.next()).value, 2);
  await assert.rejects(() => gen.next());
});

test("abandoning the generator cancels the RPC", async () => {
  const s = new FakeStream<number>();
  const gen = streamEvents<number>(s.asStream(), { pauseAbove: 4 });
  const { first } = await prime(gen);
  s.push(1);
  assert.equal((await first).value, 1);
  await gen.return(undefined);
  assert.equal(s.cancelled, true);
});

test("with no bound given, a slow consumer pauses the producer instead of queueing forever", async () => {
  const s = new FakeStream<number>();
  const gen = streamEvents<number>(s.asStream());
  const { first } = await prime(gen);
  let sent = 0;
  while (s.push(sent)) sent++;
  assert.equal(sent, DEFAULT_PAUSE_ABOVE);
  assert.equal((await first).value, 0);
  await gen.return(undefined);
});

class FakeWriteCall extends EventEmitter {
  frames: string[] = [];
  write(v: string): boolean {
    this.frames.push(v);
    return true;
  }
  end(): void {
    this.frames.push("end");
  }
  cancel(): void {
    this.frames.push("cancel");
  }
}

// eu, 24 Nov 2026: a relayed backup cut after its age header looked whole to the destination, which kept it.
test("the last frame goes only after every chunk, and a cut stream never sends it", async () => {
  const whole = new FakeWriteCall();
  pumpClientStream<string>(
    whole,
    "header",
    (async function* () {
      yield Buffer.from("a");
      yield Buffer.from("b");
    })(),
    (b) => b.toString(),
    () => {},
    () => "trailer",
  );
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(whole.frames, ["header", "a", "b", "trailer", "end"]);

  const cut = new FakeWriteCall();
  pumpClientStream<string>(
    cut,
    "header",
    (async function* () {
      yield Buffer.from("a");
      throw new Error("the source failed");
    })(),
    (b) => b.toString(),
    () => {},
    () => "trailer",
  );
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(cut.frames, ["header", "a", "cancel"]);
});

test("an abort ends a quiet stream and cancels the call", async () => {
  const s = new FakeStream<number>();
  const ac = new AbortController();
  const gen = streamEvents<number>(s.asStream(), { signal: ac.signal });
  const { first } = await prime(gen);

  ac.abort();
  assert.equal((await first).done, true);
  assert.equal(s.cancelled, true);
});
