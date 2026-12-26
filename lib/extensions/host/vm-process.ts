// The Extension Host: a child of the panel that runs workers, each execution in a fresh QuickJS VM.
// It holds no secret and reaches nothing: its only way out is a `call` message the panel judges.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";

import {
  EvalFlags,
  QuickJS,
  type JSValueHandle,
  type QuickJSOptions,
} from "quickjs-wasi";

import {
  CALLS_PER_RUN,
  type CallReply,
  type ErrorCode,
  type Failure,
  type FromChild,
  type Outcome,
  OVER_CALLS,
  type RunMessage,
  type ToChild,
} from "./protocol";

const MAX_LOG_LINES = 200;
const MAX_LOG_CHARS = 2_000;
// A 256 KB request body, escaped as JSON at its worst.
const MAX_INPUT_CHARS = 2 * 1024 * 1024;
const MAX_RESULT_CHARS = 1024 * 1024;

// Captured before the worker runs, so it can't swap JSON or console underneath them.
const PRELUDE = `(() => {
  const call = globalThis.__host_call, log = globalThis.__host_log;
  const stringify = JSON.stringify, toText = String;
  delete globalThis.__host_call;
  delete globalThis.__host_log;
  const line = (args) => args.map((a) => {
    if (typeof a === "string") return a;
    try { return stringify(a) ?? toText(a); } catch { return toText(a); }
  }).join(" ");
  const out = (level) => (...args) => log(level, line(args));
  globalThis.console = Object.freeze({ log: out("log"), info: out("log"), debug: out("log"), warn: out("error"), error: out("error") });
  globalThis.__deplo = Object.freeze({
    call: (action, input) => call(toText(action), stringify(input === undefined ? {} : input) ?? "null"),
  });
  return (fn, ...args) => Promise.resolve().then(() => fn(...args)).then((v) => stringify(v === undefined ? null : v) ?? "null");
})()`;

const send = (m: FromChild) => process.send!(m);

function compile(file: string): Promise<WebAssembly.Module> {
  // The image ships the bundle with these files beside it; a checkout reads the package's own.
  const beside = join(import.meta.dirname, file);
  const path = existsSync(beside)
    ? beside
    : createRequire(import.meta.url).resolve(`quickjs-wasi/${file}`);
  return WebAssembly.compile(readFileSync(path));
}

type Pending = (reply: CallReply) => void;
const replies = new Map<string, Map<number, Pending>>();

function classify(e: unknown, deadline: number): Failure {
  // QuickJS's own errors only: a worker's may use the same words.
  const own = e instanceof Error && e.name === "InternalError" ? e.message : "";
  if (own === "out of memory") return "memory";
  if (Date.now() >= deadline || own === "interrupted") return "timeout";
  return "exception";
}

const describe = (value: unknown): string => {
  if (value instanceof Error)
    return `${value.name ?? "Error"}: ${value.message}`.slice(0, 1_000);
  try {
    return String(JSON.stringify(value) ?? value).slice(0, 1_000);
  } catch {
    return "The worker threw a value that cannot be shown.";
  }
};

// QuickJS says "interrupted" and "out of memory"; the card says which limit, in the manifest's numbers.
function failed(e: unknown, job: RunMessage, deadline: number): Outcome {
  const failure = classify(e, deadline);
  const message =
    failure === "timeout"
      ? `It ran past ${job.timeoutMs} ms.`
      : failure === "memory"
        ? `It went past its ${job.memoryLimitMb} MB of memory.`
        : describe(e);
  return { ok: false, failure, message };
}

async function execute(
  job: RunMessage,
  engine: Pick<QuickJSOptions, "wasm" | "extensions">,
): Promise<Outcome> {
  const deadline = Date.now() + job.timeoutMs;
  const options: QuickJSOptions = {
    ...engine,
    memoryLimit: job.memoryLimitMb * 1024 * 1024,
    interruptHandler: () => Date.now() > deadline,
    timezoneOffset: 0,
  };
  // Keys and cipher state are not in QuickJS's count, so the whole VM gets a ceiling (64 KB pages).
  setFlagsFromString(
    `--wasm-max-mem-pages=${(job.memoryLimitMb * 2 + 8) * 16}`,
  );
  let vm: QuickJS;
  try {
    vm = await QuickJS.create(options);
  } catch (e) {
    return { ok: false, failure: "crash", message: describe(e) };
  }
  const pending = new Map<number, Pending>();
  replies.set(job.exec, pending);
  // Errors the panel refused with, kept alive so their identity can't be reused while we compare.
  const refusals = new Map<number, JSValueHandle>();
  const refusalCodes = new Map<number, ErrorCode>();
  let nextCall = 0;
  let logged = 0;

  try {
    return await new Promise<Outcome>((resolve) => {
      let over = false;
      const finish = (o: Outcome) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        resolve(o);
      };
      const timer = setTimeout(
        () =>
          finish({
            ok: false,
            failure: "timeout",
            message: `It ran past ${job.timeoutMs} ms.`,
          }),
        job.timeoutMs,
      );
      const guard = (fn: () => void) => {
        if (over) return;
        try {
          fn();
        } catch (e) {
          finish(failed(e, job, deadline));
        }
      };

      const mkError = vm.evalCode(
        `(code, message) => { const e = new Error(message); e.name = "DeploError"; e.code = code; return e; }`,
      );
      const newError = (code: ErrorCode, message: string) =>
        vm.callFunction(
          mkError,
          vm.undefined,
          vm.newString(code),
          vm.newString(message),
        );
      const refusalError = (code: ErrorCode, message: string) => {
        const err = newError(code, message);
        refusals.set(err.identity, err.dup());
        refusalCodes.set(err.identity, code);
        return err;
      };
      // One promise for every call past the limit, so an endless loop sends and keeps nothing.
      let overCalls: JSValueHandle | null = null;
      const refuseOver = () => {
        const deferred = vm.newPromise();
        deferred.reject(refusalError("RATE_LIMITED", OVER_CALLS));
        return deferred.handle;
      };
      const hostCall = vm.newFunction("__host_call", (action, input) => {
        // The panel judges the first one past it, for the log.
        if (nextCall > CALLS_PER_RUN) return (overCalls ??= refuseOver());
        const id = nextCall++;
        const deferred = vm.newPromise();
        pending.set(id, (reply) =>
          guard(() => {
            pending.delete(id);
            if (reply.ok) deferred.resolve(vm.hostToHandle(reply.value));
            else
              deferred.reject(
                (reply.refusal ? refusalError : newError)(
                  reply.code,
                  reply.message,
                ),
              );
            vm.executePendingJobs();
          }),
        );
        send({
          t: "call",
          exec: job.exec,
          callId: id,
          action: action.toString().slice(0, 200),
          input: input.toString().slice(0, MAX_INPUT_CHARS),
        });
        return deferred.handle;
      });
      const hostLog = vm.newFunction("__host_log", (level, text) => {
        if (++logged > MAX_LOG_LINES) return vm.undefined;
        send({
          t: "log",
          exec: job.exec,
          level: level.toString() === "error" ? "error" : "log",
          text:
            logged === MAX_LOG_LINES
              ? "(further lines of this run are dropped)"
              : text.toString().slice(0, MAX_LOG_CHARS),
        });
        return vm.undefined;
      });
      vm.setProp(vm.global, "__host_call", hostCall);
      vm.setProp(vm.global, "__host_log", hostLog);

      guard(() => {
        const run = vm.evalCode(PRELUDE);
        const loaded = vm.evalCode(
          job.source,
          "worker/index.mjs",
          EvalFlags.TYPE_MODULE,
        );
        vm.executePendingJobs();
        void vm.resolvePromise(loaded).then((r) =>
          guard(() => {
            if ("error" in r)
              return finish({
                ok: false,
                failure: "exception",
                message: describe(vm.dump(r.error)),
              });
            const group = r.value.getProp(job.group);
            const fn =
              vm.typeof(group) === "object" ? group.getProp(job.name) : group;
            if (vm.typeof(fn) !== "function")
              return finish({
                ok: false,
                failure: "exception",
                message: `The worker exports no ${job.group}["${job.name}"].`,
              });
            const result = vm.callFunction(
              run,
              vm.undefined,
              fn,
              vm.hostToHandle(job.input),
              ...(job.caller ? [vm.hostToHandle(job.caller)] : []),
            );
            vm.executePendingJobs();
            void vm
              .resolvePromise(result)
              .then(
                (o) =>
                  guard(() => {
                    if ("error" in o) {
                      const error: unknown = vm.dump(o.error);
                      if (refusals.has(o.error.identity))
                        return finish({
                          ok: false,
                          failure: null,
                          message: describe(error),
                          code: refusalCodes.get(o.error.identity),
                        });
                      return finish(failed(error, job, deadline));
                    }
                    const text = o.value.toString();
                    if (text.length > MAX_RESULT_CHARS)
                      return finish({
                        ok: false,
                        failure: "exception",
                        message: "The worker returned more than 1 MB.",
                      });
                    finish({ ok: true, value: JSON.parse(text) });
                  }),
                // Disposing a VM still waiting cancels this; the run has already ended.
              )
              .catch(() => {});
          }),
        );
      });
    });
  } finally {
    replies.delete(job.exec);
    // An interrupted VM refuses to dispose; the child lives on, and the VM is garbage.
    try {
      for (const h of refusals.values()) h.dispose();
      vm.dispose();
    } catch {}
  }
}

async function main() {
  const engine = {
    wasm: await compile("quickjs.wasm"),
    extensions: [
      { name: "crypto", wasm: await compile("crypto.so") },
      { name: "encoding", wasm: await compile("encoding.so") },
    ],
  };
  // One at a time: the panel queues, so a busy worker never eats another's time limit.
  process.on("message", (m: ToChild) => {
    if (m.t === "reply") replies.get(m.exec)?.get(m.callId)?.(m.reply);
    else if (m.t === "run")
      void execute(m, engine).then((outcome) =>
        send({ t: "done", exec: m.exec, outcome }),
      );
  });
  process.on("disconnect", () => process.exit(0));
  send({ t: "ready" });
}

void main();
