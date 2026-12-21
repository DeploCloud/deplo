// The worker the Extension Host tests install: every v1 read, the limits and each way to fail.
const call = (action, input) => globalThis.__deplo.call(action, input);

const attempt = async (action, input) => {
  try {
    return { ok: true, value: await call(action, input) };
  } catch (e) {
    return { ok: false, code: e.code, message: e.message, name: e.name };
  }
};

// Module state: a fresh VM per run starts it at 0 every time.
let runs = 0;

export const functions = {
  call: ({ action, input }) => attempt(action, input),
  // The same, under another function: the writes test guards it with a capability.
  create: ({ action, input }) => attempt(action, input),
  reads: async ({ appId, databaseId }) => ({
    "apps.list": await attempt("apps.list", {}),
    "apps.read": await attempt("apps.read", { appId }),
    "domains.read": await attempt("domains.read", { appId }),
    "apps.env.read": await attempt("apps.env.read", { appId }),
    "databases.list": await attempt("databases.list", { limit: 10 }),
    "databases.read": await attempt("databases.read", { databaseId }),
    "backups.read": await attempt("backups.read", {}),
    "logs.read": await attempt("logs.read", { appId, lines: 10 }),
    "metrics.read": await attempt("metrics.read", { appId }),
    "activity.read": await attempt("activity.read", { limit: 5 }),
    "team.read": await attempt("team.read", {}),
    "members.read": await attempt("members.read", {}),
    "servers.read": await attempt("servers.read", { offset: 0 }),
  }),
  many: async ({ n, action }) => {
    const codes = [];
    for (let i = 0; i < n; i++)
      codes.push((await attempt(action, {})).code ?? "ok");
    return codes;
  },
  loop: () => {
    for (;;);
  },
  asyncLoop: async () => {
    await attempt("team.read", {});
    for (;;);
  },
  hang: () => new Promise(() => {}),
  hog: () => {
    const kept = [];
    for (;;) kept.push("x".repeat(1024) + kept.length);
  },
  boom: () => {
    throw new Error("boom");
  },
  refused: () => call("apps.delete", {}),
  counter: () => {
    runs += 1;
    globalThis.leak = (globalThis.leak ?? 0) + 1;
    return { runs, leak: globalThis.leak };
  },
  log: () => {
    console.log("hello", { from: "the worker" });
    console.error("something went wrong");
    return null;
  },
  globals: () => ({
    process: typeof process,
    require: typeof require,
    fetch: typeof fetch,
    setTimeout: typeof setTimeout,
    deplo: Object.keys(globalThis.__deplo),
    hostCall: typeof globalThis.__host_call,
  }),
};

export const schedules = {
  tick: async () => (await call("apps.list", {})).length,
};

export const events = {
  "deployment.succeeded": (payload) => ({ received: payload }),
};
