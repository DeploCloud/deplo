import { test } from "node:test";
import assert from "node:assert/strict";

import { detectMigrationSource } from "./detect";
import {
  __resetMigrationFetchForTest,
  __setMigrationFetchForTest,
} from "./transport";
import { __resetCoolifyRateLimitForTest } from "./coolify/request";

const DOKPLOY_KEY = "dok_1a2b3c4d5e6f7g8h";
const COOLIFY_TOKEN = "3|abcdefghijklmnopqrstuvwxyz012345";
const DEPLO_TOKEN = "deplo_abcdefghijklmnopqrstuvwxyz";
const BASE = "https://panel.test";

function reset(t: { after: (fn: () => void) => void }): void {
  t.after(__resetMigrationFetchForTest);
  t.after(__resetCoolifyRateLimitForTest);
}

function only(match: string, body: unknown = []): string[] {
  const seen: string[] = [];
  __setMigrationFetchForTest(async (url) => {
    seen.push(url);
    if (url.includes(match))
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    return new Response(JSON.stringify({ message: "Unauthenticated." }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  });
  return seen;
}

test("a Dokploy answers as a Dokploy", async (t) => {
  reset(t);
  const seen = only("/api/project.all");
  assert.equal(await detectMigrationSource(BASE, DOKPLOY_KEY), "dokploy");
  assert.equal(seen.length, 1);
});

test("a Coolify answers as a Coolify", async (t) => {
  reset(t);
  const seen = only("/api/v1/projects");
  assert.equal(await detectMigrationSource(BASE, COOLIFY_TOKEN), "coolify");
  assert.equal(seen.length, 1);
});

test("the token's shape only chooses the order, never the answer", async (t) => {
  reset(t);
  const seen = only("/api/v1/projects");
  assert.equal(await detectMigrationSource(BASE, DOKPLOY_KEY), "coolify");
  assert.equal(seen.length, 2);
  assert.ok(seen[0].includes("/api/project.all"));
});

test("a machine that does not answer is asked exactly once", async (t) => {
  reset(t);
  let calls = 0;
  __setMigrationFetchForTest(async () => {
    calls += 1;
    throw Object.assign(new TypeError("fetch failed"), {
      cause: { code: "ECONNREFUSED" },
    });
  });
  await assert.rejects(
    detectMigrationSource(BASE, DOKPLOY_KEY),
    /Nothing is listening/,
  );
  assert.equal(calls, 1);
});

test("Cloudflare's 521 stops the detection instead of quoting its page", async (t) => {
  reset(t);
  const seen: string[] = [];
  __setMigrationFetchForTest(async (url) => {
    seen.push(url);
    return new Response(
      JSON.stringify({ title: "Error 521: Web server is down" }),
      { status: 521, headers: { "cf-ray": "8f0b2c1d9e00-FRA" } },
    );
  });
  await assert.rejects(detectMigrationSource(BASE, DOKPLOY_KEY), (e: Error) => {
    assert.equal(e.name, "PanelUnreachableError");
    assert.match(e.message, /Cloudflare answered for panel\.test/);
    assert.match(e.message, /nothing is running behind it \(521\)/);
    assert.doesNotMatch(e.message, /Error 521: Web server is down/);
    return true;
  });
  assert.equal(seen.length, 1, "the other platform is never tried");
});

test("both refusing names both refusals", async (t) => {
  reset(t);
  __setMigrationFetchForTest(
    async (url) =>
      new Response(
        JSON.stringify({
          message: url.includes("v1") ? "Invalid token." : "no",
        }),
        { status: 401, headers: { "content-type": "application/json" } },
      ),
  );
  await assert.rejects(detectMigrationSource(BASE, DOKPLOY_KEY), (e: Error) => {
    const [headline, ...log] = e.message.split("\n");
    assert.match(headline, /^Deplo could not read https:\/\/panel\.test/);
    assert.doesNotMatch(headline, /request failed|refused/);
    assert.deepEqual(
      log.map((l) => l.split(" check: ")[0]),
      ["Dokploy", "Coolify"],
    );
    return true;
  });
});

test("a Coolify that refuses the token is named as one", async (t) => {
  reset(t);
  __setMigrationFetchForTest(async (url) => {
    if (url.endsWith("/api/health")) return new Response("OK", { status: 200 });
    return new Response(JSON.stringify({ message: "API is disabled." }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
  });
  await assert.rejects(
    detectMigrationSource(BASE, COOLIFY_TOKEN),
    (e: Error) => {
      assert.match(e.message, /That is a Coolify panel/);
      assert.match(e.message, /API is turned off/);
      return true;
    },
  );
});

test("somebody's front page on /api/health decides nothing", async (t) => {
  reset(t);
  __setMigrationFetchForTest(async (url) => {
    if (url.endsWith("/api/health"))
      return new Response("<!doctype html><html></html>", { status: 200 });
    return new Response(JSON.stringify({ message: "Unauthenticated." }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  });
  await assert.rejects(
    detectMigrationSource(BASE, COOLIFY_TOKEN),
    /could not read/,
  );
});

test("a Deplo answers as a Deplo, and only its own API is asked", async (t) => {
  reset(t);
  const seen: string[] = [];
  const auth: (string | null)[] = [];
  __setMigrationFetchForTest(async (url, init) => {
    seen.push(url);
    auth.push(new Headers(init?.headers).get("authorization"));
    return new Response(
      JSON.stringify({ data: { viewerTeam: { id: "team_1", name: "Acme" } } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  });
  assert.equal(await detectMigrationSource(BASE, DEPLO_TOKEN), "deplo");
  assert.deepEqual(seen, [`${BASE}/api/graphql`]);
  assert.deepEqual(auth, [`Bearer ${DEPLO_TOKEN}`]);
});

test("a Deplo that refuses its token says so, not that it is unknown", async (t) => {
  reset(t);
  __setMigrationFetchForTest(
    async () =>
      new Response(
        JSON.stringify({
          data: { viewerTeam: null },
          errors: [{ message: "Not authorized" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  );
  await assert.rejects(detectMigrationSource(BASE, DEPLO_TOKEN), (e: Error) => {
    assert.match(e.message, /^That Deplo refused the token/);
    assert.match(e.message, /Reveal secret values/);
    return true;
  });
});

test("a Deplo token pasted against a Dokploy names the mix-up", async (t) => {
  reset(t);
  __setMigrationFetchForTest(async (url) => {
    if (url.endsWith("/api/health"))
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    return new Response("<!doctype html><html></html>", { status: 404 });
  });
  await assert.rejects(
    detectMigrationSource(BASE, DEPLO_TOKEN),
    /That is a Dokploy panel, and the token is a Deplo one/,
  );
});

test("Deplo's own address is named as Deplo, not as a Dokploy", async (t) => {
  reset(t);
  __setMigrationFetchForTest(async (url) => {
    if (url.endsWith("/api/health"))
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    if (url.endsWith("/api/graphql"))
      return new Response(
        JSON.stringify({ errors: [{ message: "Must provide query string." }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    return new Response("<!doctype html><html></html>", { status: 404 });
  });
  await assert.rejects(detectMigrationSource(BASE, DOKPLOY_KEY), (e: Error) => {
    assert.match(e.message, /^That is a Deplo\. Paste one of its API tokens/);
    return true;
  });
});

test("a Dokploy that refuses the token is still a Dokploy", async (t) => {
  reset(t);
  const seen: string[] = [];
  __setMigrationFetchForTest(async (url) => {
    seen.push(url);
    if (url.endsWith("/api/health"))
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    return new Response(JSON.stringify({ message: "Unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  });
  await assert.rejects(
    detectMigrationSource(BASE, DOKPLOY_KEY),
    /That is a Dokploy panel/,
  );
  assert.ok(seen.some((u) => u.endsWith("/api/graphql")));
});
