import "server-only";

import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { Caller } from "@deplocloud/sdk/manifest";

import { newId } from "../../ids";
import type { CallReply, FromChild, Group, Outcome, ToChild } from "./protocol";

export interface Execution {
  slug: string;
  group: Group;
  name: string;
  input: unknown;
  caller?: Caller;
  timeoutMs: number;
  memoryLimitMb: number;
  onCall: (action: string, input: string) => Promise<CallReply>;
  // Asked when its turn in the queue comes: an outcome ends it there, the worker's source starts it.
  turn: () => Promise<Outcome | string>;
  // The next turn waits for it, so a failure that pauses the worker is counted by then.
  ended: (o: Outcome) => Promise<unknown>;
}

interface Job extends Execution {
  exec: string;
  done: (o: Outcome) => void;
}

// Past the worker's own limit, the child itself is stuck: it is killed and the run times out.
const WATCHDOG_GRACE_MS = 5_000;
const RESTART_MS = 1_000;
// Runs one extension may have waiting or going for one trigger, so a flood of one never refuses another.
export const RUNS_WAITING = 100;
// Nobody asks again for an event, and it holds only a few ids.
export const EVENTS_WAITING = 1_000;

interface HostState {
  child: ChildProcess | null;
  ready: boolean;
  // Whether the panel wants a host: a child that dies is started again only then.
  wanted: boolean;
  queue: Job[];
  // Runs admitted and not over, by installation and trigger.
  admitted: Map<string, number>;
  // Which start was each extension's last, by slug: the one that waited longest is next.
  turns: Map<string, number>;
  started: number;
  current: Job | null;
  counted: Promise<unknown>;
  // Set only while the child has the current job.
  watchdog: ReturnType<typeof setTimeout> | null;
  restart: ReturnType<typeof setTimeout> | null;
}

const KEY = Symbol.for("deplo.extensions.host");
const g = globalThis as unknown as { [KEY]?: HostState };
const state: HostState = (g[KEY] ??= {
  child: null,
  ready: false,
  wanted: false,
  queue: [],
  admitted: new Map(),
  turns: new Map(),
  started: 0,
  current: null,
  counted: Promise.resolve(),
  watchdog: null,
  restart: null,
});

// The image ships the child bundled beside server.js; a checkout runs its source through tsx.
function entry(): { file: string; execArgv: string[] } {
  const bundled = join(
    /* turbopackIgnore: true */ process.cwd(),
    "extension-host.mjs",
  );
  if (existsSync(/* turbopackIgnore: true */ bundled))
    return { file: bundled, execArgv: [] };
  return {
    file: join(
      /* turbopackIgnore: true */ process.cwd(),
      "lib/extensions/host/vm-process.ts",
    ),
    execArgv: ["--import", "tsx"],
  };
}

function spawnChild(): void {
  const { file, execArgv } = entry();
  let child: ChildProcess;
  try {
    // Its own file, not bundled; no inherited environment, so no DEPLO_SECRET or database address.
    child = fork(/* turbopackIgnore: true */ file, [], {
      execArgv,
      env: { NODE_ENV: process.env.NODE_ENV ?? "production" },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
  } catch (e) {
    // Out of memory throws here: from the restart's timer it would take the panel down.
    console.error("[extensions] the extension host failed:", e);
    restartLater();
    return;
  }
  state.child = child;
  state.ready = false;
  child.on("message", (m: FromChild) => onMessage(child, m));
  child.on("exit", () => onExit(child));
  child.on("error", (e) => {
    console.error("[extensions] the extension host failed:", e);
    // One that never started has no exit to come.
    if (child.pid === undefined) onExit(child);
  });
}

function onMessage(child: ChildProcess, m: FromChild): void {
  if (child !== state.child) return;
  if (m.t === "ready") {
    state.ready = true;
    pump();
    return;
  }
  const job = state.current;
  if (!job || job.exec !== m.exec) return;
  if (m.t === "log") {
    const line = `[extension:${job.slug}] ${m.text}`;
    if (m.level === "error") console.error(line);
    else console.log(line);
  } else if (m.t === "call") {
    void job
      .onCall(m.action, m.input)
      .catch((e): CallReply => {
        console.error(`[extension:${job.slug}] a call failed:`, e);
        return {
          ok: false,
          code: "INTERNAL",
          message: "INTERNAL",
          refusal: false,
        };
      })
      .then((reply) => {
        if (state.current === job && state.child === child)
          send({ t: "reply", exec: job.exec, callId: m.callId, reply });
      });
  } else if (m.t === "done") settle(job, m.outcome);
}

function onExit(child: ChildProcess): void {
  if (child !== state.child) return;
  state.child = null;
  state.ready = false;
  const job = state.current;
  if (job && state.watchdog)
    settle(job, {
      ok: false,
      failure: "crash",
      message: "The extension host stopped while it ran.",
    });
  restartLater();
}

function restartLater(): void {
  if (!state.wanted || state.restart) return;
  state.restart = setTimeout(() => {
    state.restart = null;
    if (state.wanted && !state.child) spawnChild();
  }, RESTART_MS);
  state.restart.unref?.();
}

function send(m: ToChild): void {
  state.child?.send(m);
}

function settle(job: Job, outcome: Outcome): void {
  if (state.current !== job) return;
  if (state.watchdog) clearTimeout(state.watchdog);
  state.watchdog = null;
  state.current = null;
  state.counted = job.ended(outcome).catch(() => {});
  job.done(outcome);
  pump();
}

function pump(): void {
  if (state.current || !state.ready || !state.child) return;
  const lastTurn = (j: Job) => state.turns.get(j.slug) ?? 0;
  let job = state.queue[0];
  if (!job) return;
  for (const j of state.queue) if (lastTurn(j) < lastTurn(job)) job = j;
  state.queue.splice(state.queue.indexOf(job), 1);
  state.current = job;
  const child = state.child;
  void state.counted
    .then(() => job.turn())
    .catch((e): Outcome => {
      console.error(`[extension:${job.slug}] its turn failed:`, e);
      return {
        ok: false,
        failure: null,
        message: "Deplo could not start it.",
        code: "INTERNAL",
      };
    })
    .then((next) => {
      if (state.current !== job) return;
      if (typeof next !== "string") return settle(job, next);
      if (state.child === child && state.ready) return start(child, job, next);
      // The host died meanwhile: first in line for the next one.
      state.current = null;
      state.queue.unshift(job);
      pump();
    });
}

function start(child: ChildProcess, job: Job, source: string): void {
  state.turns.set(job.slug, ++state.started);
  state.watchdog = setTimeout(() => {
    // Nothing queued may start on a child about to die.
    state.ready = false;
    settle(job, {
      ok: false,
      failure: "timeout",
      message: `It ran past ${job.timeoutMs} ms.`,
    });
    child.kill("SIGKILL");
  }, job.timeoutMs + WATCHDOG_GRACE_MS);
  send({
    t: "run",
    exec: job.exec,
    source,
    group: job.group,
    name: job.name,
    input: job.input,
    caller: job.caller,
    timeoutMs: job.timeoutMs,
    memoryLimitMb: job.memoryLimitMb,
  });
}

/** Starts the Extension Host if it is not running, and keeps it up until `stopHost`. */
export function startHost(): void {
  state.wanted = true;
  if (!state.child && !state.restart) spawnChild();
}

/** Stops the Extension Host; whatever was waiting ends without counting as the workers' failure. */
export function stopHost(): void {
  state.wanted = false;
  if (state.restart) clearTimeout(state.restart);
  state.restart = null;
  for (const job of state.queue.splice(0))
    job.done({
      ok: false,
      failure: null,
      message: "The extension host stopped.",
    });
  const child = state.child;
  if (state.current)
    settle(state.current, {
      ok: false,
      failure: null,
      message: "The extension host stopped.",
    });
  state.child = null;
  state.ready = false;
  child?.kill("SIGKILL");
}

/** Whether the child has a run of this extension right now, however long it queued before. */
export const isRunning = (slug: string): boolean =>
  !!state.watchdog && state.current?.slug === slug;

export function hostPid(): number | null {
  return state.child?.pid ?? null;
}

const runKey = (installationId: string, trigger: string) =>
  `${installationId}:${trigger}`;

/** Whether as many runs of this trigger wait as one extension may have. */
export const isBusy = (installationId: string, trigger: string): boolean =>
  (state.admitted.get(runKey(installationId, trigger)) ?? 0) >=
  (trigger === "event" ? EVENTS_WAITING : RUNS_WAITING);

/** Counts a run in and returns what counts it out; null when the extension is busy. */
export function admit(
  installationId: string,
  trigger: string,
): (() => void) | null {
  if (isBusy(installationId, trigger)) return null;
  const key = runKey(installationId, trigger);
  state.admitted.set(key, (state.admitted.get(key) ?? 0) + 1);
  return () => {
    const left = state.admitted.get(key)! - 1;
    if (left) state.admitted.set(key, left);
    else state.admitted.delete(key);
  };
}

/** Runs one export of a worker in a fresh VM, once its extension's turn comes. */
export function executeInHost(execution: Execution): Promise<Outcome> {
  startHost();
  return new Promise((done) => {
    state.queue.push({ ...execution, exec: newId("exec"), done });
    pump();
  });
}
