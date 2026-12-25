import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { imageVolumes } from "./client";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const REPO = "/v2/acme/db";
const config = (path: string) => ({ config: { Volumes: { [path]: {} } } });

function registry(routes: Record<string, unknown>) {
  const seen: string[] = [];
  globalThis.fetch = (async (url: string | URL) => {
    const path = decodeURIComponent(new URL(String(url)).pathname);
    if (path === "/v2/") return new Response("{}");
    seen.push(path.replace(`${REPO}/`, ""));
    const body = routes[path];
    return body === undefined
      ? new Response(null, { status: 404 })
      : new Response(JSON.stringify(body));
  }) as typeof fetch;
  return seen;
}

const index = (digest: string) => ({
  manifests: [{ digest, platform: { os: "linux", architecture: "amd64" } }],
});

test("a second deploy of an image asks only what its tag names now", async () => {
  const routes: Record<string, unknown> = {
    [`${REPO}/manifests/1`]: index("sha256:p1"),
    [`${REPO}/manifests/sha256:p1`]: { config: { digest: "sha256:c1" } },
    [`${REPO}/blobs/sha256:c1`]: config("/data"),
  };
  let seen = registry(routes);
  assert.deepEqual(await imageVolumes("1.1.1.1/acme/db:1"), ["/data"]);
  assert.equal(seen.length, 3);

  seen = registry(routes);
  assert.deepEqual(await imageVolumes("1.1.1.1/acme/db:1"), ["/data"]);
  assert.deepEqual(seen, ["manifests/1"]);

  // The tag moved: another digest, read again.
  routes[`${REPO}/manifests/1`] = index("sha256:p2");
  routes[`${REPO}/manifests/sha256:p2`] = { config: { digest: "sha256:c2" } };
  routes[`${REPO}/blobs/sha256:c2`] = config("/moved");
  registry(routes);
  assert.deepEqual(await imageVolumes("1.1.1.1/acme/db:1"), ["/moved"]);
});

test("a known image says nothing to a login its registry refuses", async () => {
  registry({
    [`${REPO}/manifests/2`]: { config: { digest: "sha256:c3" } },
    [`${REPO}/blobs/sha256:c3`]: config("/private"),
  });
  assert.deepEqual(await imageVolumes("1.1.1.1/acme/db:2"), ["/private"]);
  registry({});
  await assert.rejects(imageVolumes("1.1.1.1/acme/db:2"));
  await assert.rejects(imageVolumes("1.1.1.1/acme/db@sha256:c3"));
});
