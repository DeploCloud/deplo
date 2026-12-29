// The worker the Extension Host tests install: every v1 read, the limits and each way to fail.
const call = (action, input) => globalThis.__deplo.call(action, input);

const attempt = async (action, input) => {
  try {
    return { ok: true, value: await call(action, input) };
  } catch (e) {
    return { ok: false, code: e.code, message: e.message, name: e.name };
  }
};

const hex = (buffer) =>
  [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

const hmacKey = (raw) =>
  crypto.subtle.importKey(
    "raw",
    raw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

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
  together: async (n) =>
    (
      await Promise.all(
        Array.from({ length: n }, () => attempt("team.read", {})),
      )
    ).map((r) => r.code ?? "ok"),
  loop: () => {
    for (;;);
  },
  asyncLoop: async () => {
    await attempt("team.read", {});
    for (;;);
  },
  flood: () => {
    for (;;) call("team.read", {});
  },
  overAndOut: async () => {
    for (let i = 0; i < 101; i++) await attempt("team.read", {});
    await call("team.read", {});
  },
  hang: () => {
    console.log("hanging");
    return new Promise(() => {});
  },
  hog: () => {
    const kept = [];
    for (;;) kept.push("x".repeat(1024) + kept.length);
  },
  boom: () => {
    throw new Error("boom");
  },
  says: (message) => {
    throw new Error(message);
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
  names: () => Object.getOwnPropertyNames(globalThis),
  sha256: async (text) =>
    hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  hmac: async ({ key, text }) => {
    const bytes = new TextEncoder().encode(text);
    const k = await hmacKey(new TextEncoder().encode(key));
    const signature = await crypto.subtle.sign("HMAC", k, bytes);
    return {
      signature: hex(signature),
      valid: await crypto.subtle.verify("HMAC", k, signature, bytes),
      forged: await crypto.subtle.verify(
        "HMAC",
        k,
        signature,
        new TextEncoder().encode(`${text}!`),
      ),
    };
  },
  random: () => hex(crypto.getRandomValues(new Uint8Array(32)).buffer),
  // One native call, so QuickJS never gets to check the time.
  slowHash: async () => {
    const k = await crypto.subtle.importKey(
      "raw",
      new Uint8Array(8),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const slow = {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new Uint8Array(8),
      iterations: 4_000_000_000,
    };
    await crypto.subtle.deriveBits(slow, k, 256);
  },
  hogBytes: () => {
    const kept = [];
    for (;;) kept.push(crypto.getRandomValues(new Uint8Array(65_536)));
  },
  // The bytes of a key live outside QuickJS's own count.
  hogKeys: async () => {
    const kept = [];
    for (;;) {
      try {
        kept.push(await hmacKey(new Uint8Array(8_190)));
      } catch {
        return "a worker outlived its memory limit";
      }
    }
  },
};

export const schedules = {
  tick: async () => (await call("apps.list", {})).length,
};

export const events = {
  "deployment.succeeded": (payload) => ({ received: payload }),
};
